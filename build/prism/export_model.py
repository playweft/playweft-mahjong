# SPDX-License-Identifier: GPL-3.0-only
"""FP32 inference conversion of the published Prism v760 architecture.

Compare every candidate score against original Java/DJL corpus before export.
"""
import json
from pathlib import Path
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

ROOT = Path(__file__).resolve().parent
SCHEMA = json.loads((ROOT/'schema.json').read_text())
NAMES = ['ROUND_CATEGORY','ROUND_SCALAR','SEAT_CATEGORY','SEAT_SCALAR',
         'TILE_CATEGORY','EVENT_CATEGORY','EVENT_SCALAR','TRANSITION_CATEGORY',
         'TRANSITION_SCALAR','TRANSITION_CODE','DISCARD_EXACT','ACTION_EXACT',
         'RELATION_CODES','CHOSEN_MASK','BASE_MASK','GATE_KIND','VALUE_TRANSITION',
         'COMPOSITION','PIVOT_MASK']

def bundle(path):
    meta = json.loads(path.with_suffix('.json').read_text())
    binary = path.with_suffix('.bin').read_bytes()
    return {key: torch.tensor(np.frombuffer(binary, '<f4', v['count'], v['offset']).copy().reshape(v['shape']))
            for key, v in meta.items()}

def indices(raw):
    ac = raw['ACTION_COLUMN'].long()
    n, t = len(ac), len(raw['TRANSITION_CATEGORY'])
    chosen, base = torch.zeros(n,t), torch.zeros(n,t)
    kinds, value = torch.zeros(n,dtype=torch.long), torch.zeros(n,dtype=torch.long)
    comp, pivot = torch.zeros(n,4), torch.zeros(n)
    for a, row in enumerate(ac):
        _, first, count, role, ba, rep = map(int,row)
        first, count = int(ac[rep,1]), int(ac[rep,2])
        chosen[a,first:first+count] = 1
        value[a] = first
        if role == 0:
            comp[a,0]=1; pivot[a]=1; base[a,first]=1
        elif role == 1:
            comp[a,1]=1; pivot[a]=1; value[a]=int(ac[int(ac[ba,5]),1]); base[a,value[a]]=1
        elif role in (2,5):
            comp[a,2]=1; base[a,int(ac[int(ac[ba,5]),1])]=1
        elif role in (3,4,6):
            comp[a,3]=1
            for d in range(n):
                if int(ac[d,3])==0 and int(ac[d,5])==d: base[a,int(ac[d,1])]=1
        else:
            base[a,first]=1
        role_name = SCHEMA['action_roles'][role]
        if role_name in SCHEMA['gate_roles']: kinds[a]=SCHEMA['gate_roles'].index(role_name)
    codes=raw['CODES'][0].long()
    relations=torch.stack([(codes[:,:,0]>>(i*4))&15 for i in range(4)]+
                          [(codes[:,:,1]>>(i*4))&15 for i in range(3)])
    return [raw[k].long() if k.endswith('CATEGORY') or k=='TRANSITION_CODE' else raw[k]
            for k in NAMES[:12]]+[relations,chosen,base,kinds,value,comp,pivot]

class Prism(nn.Module):
    def __init__(self, weights_path):
        super().__init__()
        weights=bundle(weights_path)
        self.w=nn.ParameterDict({k:nn.Parameter(v,requires_grad=False) for k,v in weights.items()
                                 if not k.startswith(('08','09'))})
    def norm(self,x,w): return x*torch.rsqrt(torch.mean(x*x,dim=-1,keepdim=True)+1e-5)*self.w[w]
    def linear(self,x,prefix,name,bias=True):
        return F.linear(x,self.w[prefix+name],self.w[prefix+name+'Bias'] if bias else None)
    def pack(self,categories,table,kind,*scalars):
        spec=SCHEMA[kind]
        entries=torch.stack([categories[:,col]+offset for col,offset in zip(spec['embedded'],spec['offsets'])],dim=1)
        embedded=F.embedding(entries,table).flatten(1)
        return torch.cat([embedded,categories[:,spec['flags']].float(),*scalars],dim=1)
    def embed(self,cat,scalar,kind,suffix):
        return self.linear(self.pack(cat,self.w['01stateEmbedding_table'+suffix],kind,*scalar),'01stateEmbedding_','project'+suffix)
    def forward(self,*args):
        rg,rs,sg,ss,tg,eg,es,tc,ts,cross,exact,action_exact,codes,chosen,base,kind,value_at,comp,pivot=args
        tokens=torch.cat([self.embed(rg,[rs],'ROUND','G'),self.embed(sg,[ss],'SEAT','P'),
                          self.embed(tg,[],'TILE','T'),self.embed(eg,[es],'EVENT','E')],dim=0)
        offsets=torch.arange(7,device=codes.device).reshape(7,1,1)*16
        for layer in range(2):
            prefix=f'0{2+layer}encoder{layer}_'
            norm=self.norm(tokens,prefix+'attentionNorm')
            qkv=self.linear(norm,prefix,'qkv')
            q=qkv[:,:128].reshape(-1,8,16).permute(1,0,2)
            k=qkv[:,128:256].reshape(-1,8,16).permute(1,0,2)
            v=qkv[:,256:].reshape(-1,8,16).permute(1,0,2)
            relation=F.embedding(codes+offsets,self.w[prefix+'relation']).sum(0).permute(2,0,1)
            if layer==1: q=q[:,:39]; relation=relation[:,:39]
            attended=(torch.softmax(q@k.transpose(-1,-2)*0.25+relation,dim=-1)@v).permute(1,0,2).reshape(-1,128)
            tokens=tokens[:39] if layer==1 else tokens
            tokens=tokens+self.linear(attended,prefix,'output')
            tokens=tokens+self.linear(F.silu(self.linear(self.norm(tokens,prefix+'ffnNorm'),prefix,'up')),prefix,'down')
        states=self.norm(tokens,'04finalNorm_gain')
        prefix='05candidate_'
        packed=self.pack(tc,self.w[prefix+'table'],'TRANSITION',ts,exact)
        tile=torch.where(tc[:,3]>0,tc[:,3],tc[:,1])
        tile_state=states[4+torch.clamp(tile,min=1)]*(tile>0).unsqueeze(1)
        start=self.linear(packed,prefix,'project')+self.linear(tile_state,prefix,'tileEntry',False)
        q=self.linear(self.norm(start,prefix+'queryNorm'),prefix,'query').reshape(-1,8,16)
        kv=self.linear(states,prefix,'keyValue')
        k=kv[:,:128].reshape(39,8,16)
        v=kv[:,128:].reshape(39,8,16)
        ck=F.embedding(cross,self.w[prefix+'codeKey']).reshape(-1,39,8,16)
        cv=F.embedding(cross,self.w[prefix+'codeValue']).reshape(-1,39,8,16)
        logits=(q.unsqueeze(1)*(k.unsqueeze(0)+ck)).sum(-1)*0.25
        weights=torch.softmax(logits,dim=1)
        attended=(weights.unsqueeze(-1)*(v.unsqueeze(0)+cv)).sum(1).reshape(-1,128)
        z=start+self.linear(attended,prefix,'output')
        z=z+self.linear(F.silu(self.linear(self.norm(z,prefix+'ffnNorm'),prefix,'up')),prefix,'down')
        prefix='06discardValue_'
        b=(F.silu(self.linear(self.norm(z,prefix+'norm'),prefix,'hidden'))*self.w[prefix+'output']).sum(1)+(exact*self.w[prefix+'exact']).sum(1)
        def aggregate(mask):
            return torch.softmax(b.unsqueeze(0)/0.01+(1-mask)*-1e9,dim=1)@z*(mask.sum(1)>0).unsqueeze(1)
        prefix='07gates_'
        gate_input=torch.cat([self.norm(aggregate(chosen),prefix+'norm'),self.norm(aggregate(base),prefix+'norm'),states[:1].expand(chosen.shape[0],-1)],1)
        units=self.linear(gate_input,prefix,'hidden')+self.w[prefix+'kindOffset'][kind]+(self.w[prefix+'exactProjection'][kind]*action_exact.unsqueeze(1)).sum(2)
        delta=(F.silu(units)*self.w[prefix+'output'][kind]).sum(1)+self.w[prefix+'outputBias'][kind]+(action_exact*self.w[prefix+'exactOutput'][kind]).sum(1)
        initial=b[value_at]*(comp[:,0]+comp[:,1])+delta*(comp[:,1]+comp[:,2])
        peak=torch.max(initial+(1-pivot)*-1e9)*(pivot.sum()>0)
        return initial+(peak+delta)*comp[:,3]

if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument('--corpus',type=Path,required=True)
    parser.add_argument('--weights',type=Path,required=True,help='Prefix of the original exported weights.json/.bin')
    parser.add_argument('--output',type=Path,default=ROOT/'.cache/reference-model.onnx')
    parser.add_argument('--export',action='store_true')
    parser.add_argument('--export-webgpu',action='store_true',help='Write fixed-network WebGPU weights and schema')
    args=parser.parse_args()
    torch.set_num_threads(1)
    model=Prism(args.weights).eval()
    worst=0.; count=0; mismatches=0
    files=sorted(file for file in args.corpus.rglob('sample-*.json') if not file.name.endswith('.wire.json'))
    if not files: raise ValueError('No original reference samples found')
    for file in files:
        raw=bundle(file.with_suffix(''))
        inputs=indices(raw)
        with torch.no_grad(): actual=model(*inputs)
        error=float(torch.max(torch.abs(actual-raw['SCORES'])))
        worst=max(worst,error); count+=1
        mismatch=int(actual.argmax())!=int(raw['SCORES'].argmax())
        mismatches+=int(mismatch)
        if error>1e-4 or mismatch: print(file.name,error,actual.tolist(),raw['SCORES'].tolist()); raise RuntimeError('Score or action mismatch')
    print(json.dumps(dict(samples=count,max_abs_error=worst,argmax_mismatches=mismatches)))
    if args.export_webgpu:
        import hashlib
        parameters=json.loads(args.weights.with_suffix('.json').read_text())
        parameters={key:value for key,value in parameters.items() if not key.startswith(('08','09'))}
        original=args.weights.with_suffix('.bin').read_bytes()
        length=max(value['offset']+value['count']*4 for value in parameters.values())
        target=ROOT/'../../public/ai/prism-v760'
        target.mkdir(parents=True,exist_ok=True)
        (target/'weights.bin').write_bytes(original[:length])
        metadata=dict(model=dict(name='epsilon-prism-v760',architecture='epsilon-prism-v2',hidden=256,layers=2,precision='float32',
            upstream_commit='6a3698f779072b7ee945fc19b1e21531db5517df',exported_parameters_sha256=hashlib.sha256(original).hexdigest()),
            parameters=parameters,schema=SCHEMA)
        (target/'weights.json').write_text(json.dumps(metadata,separators=(',',':'))+'\n')
    if args.export:
        args.output.parent.mkdir(parents=True,exist_ok=True)
        raw=bundle(files[0].with_suffix('')); inputs=indices(raw)
        dynamic={k:{0:'events' if k.startswith('EVENT') else 'transitions' if k in ['TRANSITION_CATEGORY','TRANSITION_SCALAR','TRANSITION_CODE','DISCARD_EXACT'] else 'actions'} for k in NAMES if k.startswith('EVENT') or k.startswith('TRANSITION') or k in ['DISCARD_EXACT','ACTION_EXACT','GATE_KIND','VALUE_TRANSITION','COMPOSITION','PIVOT_MASK']}
        dynamic.update(RELATION_CODES={1:'tokens',2:'tokens'},CHOSEN_MASK={0:'actions',1:'transitions'},BASE_MASK={0:'actions',1:'transitions'},scores={0:'actions'})
        torch.onnx.export(model,tuple(inputs),str(args.output),input_names=NAMES,output_names=['scores'],dynamic_axes=dynamic,opset_version=18,dynamo=False)
