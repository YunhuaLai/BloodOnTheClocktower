// What the library stores about a role in a form that cannot be shown as it is: its English name, a slug that is often
// no English at all, and the storyteller's night reminders, some of which are only a placeholder. Pure functions,
// used by the server too.

// Mandarin syllables without tones, for telling "tianwenxuejia" from an English word.
const PINYIN_SYLLABLES = new Set(
  `a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu ca cai can cang cao ce cen ceng cha
  chai chan chang chao che chen cheng chi chong chou chu chua chuai chuan chuang chui chun chuo ci cong cou cu cuan cui
  cun cuo da dai dan dang dao de dei den deng di dian diao die ding diu dong dou du duan dui dun duo e ei en eng er fa
  fan fang fei fen feng fo fou fu ga gai gan gang gao ge gei gen geng gong gou gu gua guai guan guang gui gun guo ha hai
  han hang hao he hei hen heng hong hou hu hua huai huan huang hui hun huo ji jia jian jiang jiao jie jin jing jiong jiu
  ju juan jue jun ka kai kan kang kao ke kei ken keng kong kou ku kua kuai kuan kuang kui kun kuo la lai lan lang lao le
  lei leng li lia lian liang liao lie lin ling liu long lou lu luan lun luo lv lve ma mai man mang mao me mei men meng mi
  mian miao mie min ming miu mo mou mu na nai nan nang nao ne nei nen neng ni nian niang niao nie nin ning niu nong nou
  nu nuan nuo nv nve o ou pa pai pan pang pao pei pen peng pi pian piao pie pin ping po pou pu qi qia qian qiang qiao qie
  qin qing qiong qiu qu quan que qun ran rang rao re ren reng ri rong rou ru ruan rui run ruo sa sai san sang sao se sen
  seng sha shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo si song sou su
  suan sui sun suo ta tai tan tang tao te teng ti tian tiao tie ting tong tou tu tuan tui tun tuo wa wai wan wang wei wen
  weng wo wu xi xia xian xiang xiao xie xin xing xiong xiu xu xuan xue xun ya yan yang yao ye yi yin ying yo yong you yu
  yuan yue yun za zai zan zang zao ze zei zen zeng zha zhai zhan zhang zhao zhe zhei zhen zheng zhi zhong zhou zhu zhua
  zhuai zhuan zhuang zhui zhun zhuo zi zong zou zu zuan zui zun zuo`.split(/\s+/),
);

// English words and proper names that happen to split into pinyin ("sa-ge", "pi-xie").
const NOT_PINYIN = new Set([
  "alice", "amaniti", "antiquarian", "banshee", "caboose", "changeling", "chili", "courier", "dean", "eye", "fang-gu",
  "geisha", "guide", "hangman", "kazali", "mole", "nature", "page", "penance", "pixie", "politician", "queen", "ranger",
  "repentance", "route", "sage", "seer", "silver", "siren", "yeti", "yin-yang-sage",
]);

// Slugs that pass every test below and are still not a name: keyboard noise that happens to have vowels ("rsiywmx"),
// pinyin glued to an English word ("laobing-button"), two words run together, an editor's note ("migo-redacted").
// Only the display leaves them out: englishName itself stays, saved games find their roles by it.
const NOT_A_NAME = new Set([
  "afonb", "agentzero", "eruuskk", "euktds", "laobing-button", "migo-redacted", "rsiywmx", "typespeed", "vasgsjakd",
  "wushirens", "yhuguyhgu",
]);

const SMALL_WORDS = new Set(["a", "an", "and", "at", "from", "in", "of", "on", "the", "to", "with"]);
// The longest English word among the names is "extraterrestrial".
const LONGEST_WORD = 16;

// The fewest syllables a word splits into; Infinity when it does not.
function countSyllables(word) {
  const fewest = [0]; // fewest[n]: for the first n letters
  for (let end = 1; end <= word.length; end += 1) {
    fewest[end] = Infinity;
    for (let start = Math.max(0, end - 6); start < end; start += 1) {
      if (PINYIN_SYLLABLES.has(word.slice(start, end))) {
        fewest[end] = Math.min(fewest[end], fewest[start] + 1);
      }
    }
  }
  return fewest[word.length];
}

// All of it, and two syllables or more: one English word in it ("gu-keeper") or a single syllable ("sun") is enough
// for a name.
function isPinyin(words) {
  const count = words.reduce((sum, word) => sum + countSyllables(word), 0);
  return count >= 2 && count < Infinity && !NOT_PINYIN.has(words.join("-"));
}

// Author's codes and keyboard noise: no vowel ("pkx"), a letter three times running, or a j, v or q before a letter
// that never follows it in English ("uwhqchq").
function looksLikeWord(word) {
  return (
    word.length > 1 &&
    word.length <= LONGEST_WORD &&
    /[aeiouy]/.test(word) &&
    !/(.)\1\1|[jv](?![aeiouvy])|q(?!u)/.test(word)
  );
}

/**
 * The English name to show for a role ("high-priestess" -> "High Priestess"), or "" when what is stored is not one:
 * many roles were imported with their author's own code or with pinyin. A name is shown only if
 * - it is made of the letters a-z and hyphens (no digits: "xitele111", "4-futureking"),
 * - each part looks like a word (looksLikeWord),
 * - it does not read as pinyin from beginning to end (isPinyin),
 * - it is not one of the slugs listed in NOT_A_NAME.
 * In doubt it is left out: an English name that also reads as pinyin has to be put into NOT_PINYIN.
 */
export function getEnglishDisplayName(role) {
  const slug = String(role?.englishName || "").trim();
  const words = slug.split("-");
  if (
    !/^[a-z]+(?:-[a-z]+)*$/.test(slug) ||
    NOT_A_NAME.has(slug) ||
    !words.every((word) => SMALL_WORDS.has(word) || looksLikeWord(word)) ||
    isPinyin(words)
  ) {
    return "";
  }

  const name = words
    .map((word, index) => (index && SMALL_WORDS.has(word) ? word : word[0].toUpperCase() + word.slice(1)))
    .join(" ");
  return name.toLowerCase() === String(role.name || "").trim().toLowerCase() ? "" : name; // named in English
}

const LINE_BREAK = /\s*(?:<br\s*\/?>|\r?\n)\s*/i;

// The paragraphs of a reminder; none when it only holds a place. In the imported scripts a role that wakes but has no
// text got a number ("1", "111"), a lone "。", "无" or the editor's "Text": without spaces, punctuation and digits
// nothing is left of those, or only that word.
function readReminder(value) {
  const text = String(value ?? "").replaceAll(":reminder:", " ").trim(); // the script tool's mark for a token
  const letters = text.replace(/[\s\d\p{P}\p{S}]/gu, "").toLowerCase();
  return ["", "无", "text"].includes(letters)
    ? []
    : text.split(LINE_BREAK).map((line) => line.trim()).filter(Boolean);
}

/** What the storyteller does with a role in one kind of night, "first" or "other", as paragraphs. */
export function getNightReminder(role, night) {
  return readReminder(night === "first" ? role?.firstNightReminder : role?.otherNightReminder);
}

/** What the storyteller does with a role at night, as [{ label, paragraphs }]; empty when there is nothing to say. */
export function getNightActions(role) {
  const first = getNightReminder(role, "first");
  const other = getNightReminder(role, "other");
  if (first.length && first.join("\n") === other.join("\n")) {
    return [{ label: "首夜和其他夜晚", paragraphs: first }];
  }
  return [
    { label: "首夜", paragraphs: first },
    { label: "其他夜晚", paragraphs: other },
  ].filter(({ paragraphs }) => paragraphs.length);
}
