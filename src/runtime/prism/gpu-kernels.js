// SPDX-License-Identifier: GPL-3.0-only
// FP32 kernels specialized to the published Prism v760 inference architecture.

export const matmul = /* wgsl */`
struct D { m:u32, n:u32, k:u32, bias:u32, silu:u32, residual:u32, pad0:u32, pad1:u32 }
@group(0) @binding(0) var<storage,read> a:array<f32>;
@group(0) @binding(1) var<storage,read> b:array<f32>;
@group(0) @binding(2) var<storage,read> bias:array<f32>;
@group(0) @binding(3) var<storage,read> residual:array<f32>;
@group(0) @binding(4) var<storage,read_write> out:array<f32>;
@group(0) @binding(5) var<uniform> d:D;
var<workgroup> aa:array<f32,256>;
var<workgroup> bb:array<f32,256>;
@compute @workgroup_size(8,8)
fn main(@builtin(local_invocation_id) l:vec3<u32>, @builtin(workgroup_id) w:vec3<u32>) {
 let row=w.y*16+l.y*2; let col=w.x*16+l.x*2;
 var sums=vec4<f32>(0.0);
 for(var block=0u; block<d.k; block+=16u) {
  for(var i=0u;i<2u;i++) { for(var j=0u;j<2u;j++) {
   let ar=row+i; let ak=block+l.x*2+j;
   var av=0.0; if(ar<d.m && ak<d.k) { av=a[ar*d.k+ak]; }
   aa[(l.y*2+i)*16+l.x*2+j]=av;
   let bk=block+l.y*2+i; let bc=col+j;
   var bv=0.0; if(bk<d.k && bc<d.n) { bv=b[bk*d.n+bc]; }
   bb[(l.y*2+i)*16+l.x*2+j]=bv;
  }}
  workgroupBarrier();
  for(var k=0u;k<16u;k++) {
   let av=vec2<f32>(aa[l.y*2*16+k],aa[(l.y*2+1)*16+k]);
   let bv=vec2<f32>(bb[k*16+l.x*2],bb[k*16+l.x*2+1]);
   sums+=vec4<f32>(av.x*bv.x,av.x*bv.y,av.y*bv.x,av.y*bv.y);
  }
  workgroupBarrier();
 }
 for(var i=0u;i<2u;i++) { for(var j=0u;j<2u;j++) {
  if(row+i<d.m && col+j<d.n) {
   let at=(row+i)*d.n+col+j;
   var value=sums[i*2+j];
   if(d.bias!=0u) { value+=bias[col+j]; }
   if(d.silu!=0u) { value=value/(1.0+exp(-value)); }
   if(d.residual!=0u) { value+=residual[at]; }
   out[at]=value;
  }
 }}
}`;

export const norm = /* wgsl */`
struct D { rows:u32, gain:u32, pad0:u32, pad1:u32 }
@group(0) @binding(0) var<storage,read> x:array<f32>;
@group(0) @binding(1) var<storage,read> weights:array<f32>;
@group(0) @binding(2) var<storage,read_write> out:array<f32>;
@group(0) @binding(3) var<uniform> d:D;
var<workgroup> sums:array<f32,64>;
@compute @workgroup_size(64)
fn main(@builtin(local_invocation_index) tid:u32,@builtin(workgroup_id) wg:vec3<u32>) {
 let row=wg.x; var sum=0.0;
 for(var i=tid;i<256u;i+=64u) { let v=x[row*256+i]; sum+=v*v; }
 sums[tid]=sum; workgroupBarrier();
 for(var step=32u;step>0u;step/=2u) { if(tid<step) { sums[tid]+=sums[tid+step]; } workgroupBarrier(); }
 let scale=inverseSqrt(sums[0]/256.0+0.00001);
 for(var i=tid;i<256u;i+=64u) { out[row*256+i]=x[row*256+i]*scale*weights[d.gain+i]; }
}`;

export const attention = /* wgsl */`
struct D { tokens:u32, queries:u32, relation:u32, pad:u32 }
@group(0) @binding(0) var<storage,read> qkv:array<f32>;
@group(0) @binding(1) var<storage,read> weights:array<f32>;
@group(0) @binding(2) var<storage,read> codes:array<u32>;
@group(0) @binding(3) var<storage,read_write> out:array<f32>;
@group(0) @binding(4) var<uniform> d:D;
var<workgroup> logits:array<f32,256>;
var<workgroup> reduce:array<f32,256>;
@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) tid:u32,@builtin(workgroup_id) wg:vec3<u32>) {
 let q=wg.x; let head=wg.y; var score=-1e30;
 if(tid<d.tokens) {
  score=0.0;
  for(var j=0u;j<16u;j++) { score+=qkv[q*384+head*16+j]*qkv[tid*384+128+head*16+j]; }
  score*=0.25;
  for(var s=0u;s<7u;s++) {
   let code=codes[s*d.tokens*d.tokens+q*d.tokens+tid];
   score+=weights[d.relation+(s*16+code)*8+head];
  }
 }
 reduce[tid]=score; workgroupBarrier();
 for(var step=128u;step>0u;step/=2u) { if(tid<step) { reduce[tid]=max(reduce[tid],reduce[tid+step]); } workgroupBarrier(); }
 let peak=reduce[0]; workgroupBarrier();
 var probability=0.0; if(tid<d.tokens) { probability=exp(score-peak); }
 logits[tid]=probability; reduce[tid]=probability; workgroupBarrier();
 for(var step=128u;step>0u;step/=2u) { if(tid<step) { reduce[tid]+=reduce[tid+step]; } workgroupBarrier(); }
 if(tid<16u) {
  var result=0.0;
  for(var k=0u;k<d.tokens;k++) { result+=logits[k]/reduce[0]*qkv[k*384+256+head*16+tid]; }
  out[q*128+head*16+tid]=result;
 }
}`;

export const gatherTile = /* wgsl */`
struct D { count:u32, pad0:u32, pad1:u32, pad2:u32 }
@group(0) @binding(0) var<storage,read> states:array<f32>;
@group(0) @binding(1) var<storage,read> tiles:array<u32>;
@group(0) @binding(2) var<storage,read_write> out:array<f32>;
@group(0) @binding(3) var<uniform> d:D;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3<u32>) {
 let at=id.x; if(at>=d.count*256u) { return; }
 let tile=tiles[at/256u]; var value=0.0;
 if(tile>0u) { value=states[(4u+tile)*256u+at%256u]; }
 out[at]=value;
}`;

export const crossAttention = /* wgsl */`
struct D { count:u32, codeKey:u32, codeValue:u32, pad:u32 }
@group(0) @binding(0) var<storage,read> queries:array<f32>;
@group(0) @binding(1) var<storage,read> memory:array<f32>;
@group(0) @binding(2) var<storage,read> codes:array<u32>;
@group(0) @binding(3) var<storage,read> weights:array<f32>;
@group(0) @binding(4) var<storage,read_write> out:array<f32>;
@group(0) @binding(5) var<uniform> d:D;
var<workgroup> logits:array<f32,64>;
var<workgroup> reduce:array<f32,64>;
@compute @workgroup_size(64)
fn main(@builtin(local_invocation_index) tid:u32,@builtin(workgroup_id) wg:vec3<u32>) {
 let t=wg.x; let head=wg.y; var score=-1e30;
 if(tid<39u) {
  score=0.0; let code=codes[t*39u+tid];
  for(var j=0u;j<16u;j++) {
   score+=queries[t*128u+head*16u+j]*(memory[tid*256u+head*16u+j]+weights[d.codeKey+code*128u+head*16u+j]);
  }
  score*=0.25;
 }
 reduce[tid]=score; workgroupBarrier();
 for(var step=32u;step>0u;step/=2u) { if(tid<step) { reduce[tid]=max(reduce[tid],reduce[tid+step]); } workgroupBarrier(); }
 let peak=reduce[0]; workgroupBarrier();
 var probability=0.0; if(tid<39u) { probability=exp(score-peak); }
 logits[tid]=probability; reduce[tid]=probability; workgroupBarrier();
 for(var step=32u;step>0u;step/=2u) { if(tid<step) { reduce[tid]+=reduce[tid+step]; } workgroupBarrier(); }
 if(tid<16u) {
  var result=0.0;
  for(var k=0u;k<39u;k++) {
   let code=codes[t*39u+k];
   let value=memory[k*256u+128u+head*16u+tid]+weights[d.codeValue+code*128u+head*16u+tid];
   result+=logits[k]/reduce[0]*value;
  }
  out[t*128u+head*16u+tid]=result;
 }
}`;

export const discardValue = /* wgsl */`
struct D { count:u32, outputWeight:u32, exactWeight:u32, pad:u32 }
@group(0) @binding(0) var<storage,read> hidden:array<f32>;
@group(0) @binding(1) var<storage,read> exact:array<f32>;
@group(0) @binding(2) var<storage,read> weights:array<f32>;
@group(0) @binding(3) var<storage,read_write> out:array<f32>;
@group(0) @binding(4) var<uniform> d:D;
var<workgroup> sums:array<f32,64>;
@compute @workgroup_size(64)
fn main(@builtin(local_invocation_index) tid:u32,@builtin(workgroup_id) wg:vec3<u32>) {
 let row=wg.x; var value=0.0;
 for(var j=tid;j<256u;j+=64u) { value+=hidden[row*256u+j]*weights[d.outputWeight+j]; }
 sums[tid]=value; workgroupBarrier();
 for(var step=32u;step>0u;step/=2u) { if(tid<step) { sums[tid]+=sums[tid+step]; } workgroupBarrier(); }
 if(tid==0u) {
  var result=sums[0];
  for(var j=0u;j<8u;j++) { result+=exact[row*8u+j]*weights[d.exactWeight+j]; }
  out[row]=result;
 }
}`;

export const aggregate = /* wgsl */`
struct D { transitions:u32, actions:u32, pad0:u32, pad1:u32 }
@group(0) @binding(0) var<storage,read> z:array<f32>;
@group(0) @binding(1) var<storage,read> values:array<f32>;
@group(0) @binding(2) var<storage,read> masks:array<f32>;
@group(0) @binding(3) var<storage,read_write> out:array<f32>;
@group(0) @binding(4) var<uniform> d:D;
var<workgroup> probs:array<f32,256>;
var<workgroup> reduce:array<f32,256>;
@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) tid:u32,@builtin(workgroup_id) wg:vec3<u32>) {
 let row=wg.x; var valid=false; var score=-1e30;
 if(tid<d.transitions) { valid=masks[row*d.transitions+tid]>0.0; if(valid) { score=values[tid]/0.01; } }
 reduce[tid]=score; workgroupBarrier();
 for(var step=128u;step>0u;step/=2u) { if(tid<step) { reduce[tid]=max(reduce[tid],reduce[tid+step]); } workgroupBarrier(); }
 let peak=reduce[0]; workgroupBarrier();
 var probability=0.0; if(valid) { probability=exp(score-peak); }
 probs[tid]=probability; reduce[tid]=probability; workgroupBarrier();
 for(var step=128u;step>0u;step/=2u) { if(tid<step) { reduce[tid]+=reduce[tid+step]; } workgroupBarrier(); }
 let total=max(reduce[0],0.00000000000000000001); var value=0.0;
 for(var t=0u;t<d.transitions;t++) { value+=probs[t]/total*z[t*256u+tid]; }
 out[row*256u+tid]=value;
}`;

export const gateInput = /* wgsl */`
struct D { actions:u32, norm:u32, pad0:u32, pad1:u32 }
@group(0) @binding(0) var<storage,read> aggregates:array<f32>;
@group(0) @binding(1) var<storage,read> states:array<f32>;
@group(0) @binding(2) var<storage,read> weights:array<f32>;
@group(0) @binding(3) var<storage,read_write> out:array<f32>;
@group(0) @binding(4) var<uniform> d:D;
var<workgroup> sumA:array<f32,256>;
var<workgroup> sumB:array<f32,256>;
@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) tid:u32,@builtin(workgroup_id) wg:vec3<u32>) {
 let row=wg.x; let a=aggregates[row*256u+tid]; let b=aggregates[(row+d.actions)*256u+tid];
 sumA[tid]=a*a; sumB[tid]=b*b; workgroupBarrier();
 for(var step=128u;step>0u;step/=2u) {
  if(tid<step) { sumA[tid]+=sumA[tid+step]; sumB[tid]+=sumB[tid+step]; } workgroupBarrier();
 }
 out[row*768u+tid]=a*inverseSqrt(sumA[0]/256.0+0.00001)*weights[d.norm+tid];
 out[row*768u+256u+tid]=b*inverseSqrt(sumB[0]/256.0+0.00001)*weights[d.norm+tid];
 out[row*768u+512u+tid]=states[tid];
}`;

export const gateDelta = /* wgsl */`
struct D { actions:u32, kindOffset:u32, projection:u32, outputWeight:u32, outputBias:u32, exactOutput:u32, pad0:u32, pad1:u32 }
@group(0) @binding(0) var<storage,read> hidden:array<f32>;
@group(0) @binding(1) var<storage,read> exact:array<f32>;
@group(0) @binding(2) var<storage,read> kinds:array<u32>;
@group(0) @binding(3) var<storage,read> weights:array<f32>;
@group(0) @binding(4) var<storage,read_write> out:array<f32>;
@group(0) @binding(5) var<uniform> d:D;
var<workgroup> sums:array<f32,64>;
@compute @workgroup_size(64)
fn main(@builtin(local_invocation_index) tid:u32,@builtin(workgroup_id) wg:vec3<u32>) {
 let row=wg.x; let kind=kinds[row]; var value=0.0;
 for(var j=tid;j<256u;j+=64u) {
  var unit=hidden[row*256u+j]+weights[d.kindOffset+kind*256u+j];
  for(var e=0u;e<10u;e++) { unit+=weights[d.projection+(kind*256u+j)*10u+e]*exact[row*10u+e]; }
  value+=unit/(1.0+exp(-unit))*weights[d.outputWeight+kind*256u+j];
 }
 sums[tid]=value; workgroupBarrier();
 for(var step=32u;step>0u;step/=2u) { if(tid<step) { sums[tid]+=sums[tid+step]; } workgroupBarrier(); }
 if(tid==0u) {
  var result=sums[0]+weights[d.outputBias+kind];
  for(var e=0u;e<10u;e++) { result+=exact[row*10u+e]*weights[d.exactOutput+kind*10u+e]; }
  out[row]=result;
 }
}`;

export const compose = /* wgsl */`
struct D { actions:u32, pad0:u32, pad1:u32, pad2:u32 }
@group(0) @binding(0) var<storage,read> b:array<f32>;
@group(0) @binding(1) var<storage,read> delta:array<f32>;
@group(0) @binding(2) var<storage,read> valueAt:array<u32>;
@group(0) @binding(3) var<storage,read> composition:array<f32>;
@group(0) @binding(4) var<storage,read> pivot:array<f32>;
@group(0) @binding(5) var<storage,read_write> out:array<f32>;
@group(0) @binding(6) var<uniform> d:D;
fn initial(a:u32) -> f32 {
 return b[valueAt[a]]*(composition[a*4u]+composition[a*4u+1u])+delta[a]*(composition[a*4u+1u]+composition[a*4u+2u]);
}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3<u32>) {
 let a=id.x; if(a>=d.actions) { return; }
 var peak=-1e30; var present=false;
 for(var i=0u;i<d.actions;i++) { if(pivot[i]>0.0) { peak=max(peak,initial(i)); present=true; } }
 if(!present) { peak=0.0; }
 out[a]=initial(a)+(peak+delta[a])*composition[a*4u+3u];
}`;
