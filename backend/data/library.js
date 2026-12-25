const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");

const LIBRARY_DIR = process.env.BOTC_LIBRARY_DIR
  ? path.resolve(process.env.BOTC_LIBRARY_DIR)
  : path.join(__dirname, "library");
const RULES_FILE = path.join(LIBRARY_DIR, "rules.yaml");
const SCRIPTS_DIR = path.join(LIBRARY_DIR, "scripts");
const ROLES_DIR = path.join(LIBRARY_DIR, "roles");
const JINXES_DIR = path.join(LIBRARY_DIR, "jinxes");
const TERMS_FILE = path.join(LIBRARY_DIR, "terms.yaml");
const META_DIR = path.join(LIBRARY_DIR, "meta");
const ROLE_ABILITY_SCHEMA_FILE = path.join(META_DIR, "role-ability-schema.yaml");

// 模板（library/TEMPLATES.md）放在 roles/、scripts/ 里给人复制，但不是资料：r000、s000 这两个编号只给模板用，读资料库时
// 跳过，所以不进编译数据、不计数、也没有页面。模板自己的格式由 validate:data 另外检查（loadLibraryWithTemplates）。
const TEMPLATE_IDS = Object.freeze({ roles: "r000", scripts: "s000" });

function readYamlFile(filePath) {
  const content = fs.readFileSync(filePath, "utf8");
  const parsed = yaml.load(content);
  return parsed ?? null;
}

async function readYamlFileAsync(filePath) {
  const content = await fs.promises.readFile(filePath, "utf8");
  const parsed = yaml.load(content);
  return parsed ?? null;
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  }

  const workerCount = Math.min(Math.max(concurrency, 1), items.length || 1);
  await Promise.all(Array.from({ length: workerCount }, worker));
  return results;
}

function readYamlCollection(directoryPath) {
  if (!fs.existsSync(directoryPath)) {
    return [];
  }

  return fs
    .readdirSync(directoryPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && [".yaml", ".yml"].includes(path.extname(entry.name)))
    .sort((left, right) => left.name.localeCompare(right.name, "en"))
    .map((entry) => readYamlFile(path.join(directoryPath, entry.name)))
    .filter(Boolean);
}

async function readYamlCollectionAsync(directoryPath, concurrency = 32) {
  if (!fs.existsSync(directoryPath)) {
    return [];
  }

  const entries = fs
    .readdirSync(directoryPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && [".yaml", ".yml"].includes(path.extname(entry.name)))
    .sort((left, right) => left.name.localeCompare(right.name, "en"));
  const values = await mapWithConcurrency(entries, concurrency, (entry) =>
    readYamlFileAsync(path.join(directoryPath, entry.name)),
  );
  return values.filter(Boolean);
}

function makeRoleAbilityFromRole(role) {
  if (!role?.abilityData || typeof role.abilityData !== "object") {
    return null;
  }

  return {
    id: role.id,
    englishName: role.englishName,
    name: role.name,
    ...role.abilityData,
  };
}

function splitTemplates(entries, templateId) {
  return {
    entries: entries.filter((entry) => entry?.id !== templateId),
    templates: entries.filter((entry) => entry?.id === templateId),
  };
}

function assembleLibrary({ rules, termData, roles: roleFiles, scripts: scriptFiles, jinxes, roleAbilitySchema }) {
  const roles = splitTemplates(roleFiles, TEMPLATE_IDS.roles);
  const scripts = splitTemplates(scriptFiles, TEMPLATE_IDS.scripts);

  return {
    data: {
      rules: Array.isArray(rules) ? rules : [],
      scripts: scripts.entries,
      roles: roles.entries,
      jinxes,
      roleAbilities: roles.entries.map(makeRoleAbilityFromRole).filter(Boolean),
      terms: Array.isArray(termData) ? termData : Array.isArray(termData?.terms) ? termData.terms : [],
      termReplacements: Array.isArray(termData?.replacements) ? termData.replacements : [],
      roleAbilitySchema,
    },
    templates: {
      scripts: scripts.templates,
      roles: roles.templates,
      roleAbilities: roles.templates.map(makeRoleAbilityFromRole).filter(Boolean),
    },
  };
}

// { data, templates }：data 就是 loadLibraryData() 的结果，templates 是被跳过的模板条目（同一种形状，各是一个数组）。
function loadLibraryWithTemplates() {
  return assembleLibrary({
    rules: fs.existsSync(RULES_FILE) ? readYamlFile(RULES_FILE) : [],
    termData: fs.existsSync(TERMS_FILE) ? readYamlFile(TERMS_FILE) : {},
    roles: readYamlCollection(ROLES_DIR),
    scripts: readYamlCollection(SCRIPTS_DIR),
    jinxes: readYamlCollection(JINXES_DIR),
    roleAbilitySchema: fs.existsSync(ROLE_ABILITY_SCHEMA_FILE) ? readYamlFile(ROLE_ABILITY_SCHEMA_FILE) : null,
  });
}

function loadLibraryData() {
  return loadLibraryWithTemplates().data;
}

async function loadLibraryDataAsync() {
  const [rules, termData, roles, scripts, jinxes, roleAbilitySchema] = await Promise.all([
    fs.existsSync(RULES_FILE) ? readYamlFileAsync(RULES_FILE) : [],
    fs.existsSync(TERMS_FILE) ? readYamlFileAsync(TERMS_FILE) : {},
    readYamlCollectionAsync(ROLES_DIR),
    readYamlCollectionAsync(SCRIPTS_DIR),
    readYamlCollectionAsync(JINXES_DIR),
    fs.existsSync(ROLE_ABILITY_SCHEMA_FILE) ? readYamlFileAsync(ROLE_ABILITY_SCHEMA_FILE) : null,
  ]);

  return assembleLibrary({ rules, termData, roles, scripts, jinxes, roleAbilitySchema }).data;
}

module.exports = {
  TEMPLATE_IDS,
  loadLibraryData,
  loadLibraryDataAsync,
  loadLibraryWithTemplates,
};
