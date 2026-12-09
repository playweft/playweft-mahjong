import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CLAIM_LABELS } from "../../src/game/rules/constants.js";
import { YAKU_FONT_TEXT, traditionalDrawReason } from "../../src/game/rules/yaku-display.js";
import { i18n } from "../../src/i18n/index.js";
import { CAREER_RESULT_LABELS } from "../../src/ui/result/career-result-controller.js";
import { CAREER_TITLE } from "../../src/game/career/finals.js";

const root = new URL("../../", import.meta.url);
export function mahjongBrushTextGroups() {
  // These localized brush labels use system fonts in English and Korean.
  const translations = ["zh", "ja"].map((language) => i18n.getFixedT(language));
  return {
    lobby: translations.flatMap((t) => ["career", "training", "friends", "east", "south"].map((key) => t(`lobby.${key}`))).join(""),
    roomEntry: translations.map((t) => t("lobby.creating")).join(""),
    careerResult: "ABCDE" + CAREER_TITLE + Object.values(CAREER_RESULT_LABELS).map(({ title, action }) => title + action).join("") +
      translations.map((t) => t("common.lobby")).join(""),
    roundsAndWinds: "+0123456789四人東南西北一二三四局",
    actions: `跳过流局立直自摸${Object.values(CLAIM_LABELS).join("")}`,
    results: "继续等待中",
    draws: ["荒牌流局", "途中流局", "九种九牌", "四风连打", "四杠散了", "四家立直", "三家和", "流局满贯"].map(traditionalDrawReason).join(""),
    yaku: YAKU_FONT_TEXT,
  };
}
export function mahjongBrushText() {
  return [...new Set(Object.values(mahjongBrushTextGroups()).join(""))].sort().join("") + "\n";
}
const textFile = new URL("src/assets/fonts/mahjong-brush-text.txt", root);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--write")) writeFileSync(textFile, mahjongBrushText());
  else if (readFileSync(textFile, "utf8") !== mahjongBrushText()) {
    throw new Error("Brush glyph list is out of date. Run node build/fonts/mahjong-brush-text.js --write");
  }
}
