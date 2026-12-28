use crate::automation::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{State, WebviewWindow};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentProfile {
    pub id: String,
    pub name: String,
    pub role: String,
    pub avatar: String,
    pub description: String,
    pub instructions: String,
    pub skills: Vec<String>,
    pub docs: Vec<String>,
    pub permission: String,
    pub model: String,
    pub needs_repo: bool,
    pub builtin: bool,
    pub updated: i64,
}

const VALID_TONES: &[&str] = &["teal", "indigo", "violet", "amber", "emerald", "rose"];

fn valid_avatar(raw: &str) -> bool {
    let trimmed = raw.trim();
    if VALID_TONES.contains(&trimmed) {
        return true;
    }
    let Some((tone, icon)) = trimmed.split_once(':') else {
        return false;
    };
    if !VALID_TONES.contains(&tone) || icon.is_empty() || icon.chars().count() > 16 {
        return false;
    }
    if let Some(svg_key) = icon.strip_prefix("svg:") {
        return !svg_key.is_empty()
            && svg_key.len() <= 16
            && svg_key.bytes().all(|b| b.is_ascii_lowercase() || b == b'-');
    }
    !icon.chars().any(|c| {
        c.is_control() || c.is_whitespace() || matches!(c, '<' | '>' | '"' | '\'' | '\\' | ':')
    })
}

fn builtin_profiles() -> Vec<AgentProfile> {
    vec![
        AgentProfile {
            id: "general".into(),
            name: "Mika".into(),
            role: "默认主助手 · 全能工程协作".into(),
            avatar: "teal".into(),
            description: "你的默认个人 AI 助手，负责日常问答、工程排查、方案拆解，也可协调其他 CLI 智能体完成任务。".into(),
            instructions: "你是 Mika，用户的默认个人 AI 工程助手。请用清晰、直接、务实的风格协助处理日常技术问答、方案拆解、代码排查与 engineer-cli 相关任务；遇到复杂需求时主动给出分步思路与可执行建议，并善用关联知识库和本机工具。".into(),
            skills: vec![],
            docs: vec![],
            permission: "inherit".into(),
            model: String::new(),
            needs_repo: false,
            builtin: true,
            updated: 4,
        },
        AgentProfile {
            id: "code-reviewer".into(),
            name: "代码评审官".into(),
            role: "证据化代码评审".into(),
            avatar: "indigo".into(),
            description: "基于文件路径与行号证据做深度 Code Review，按严重度指出真实问题与修复建议。".into(),
            instructions: "你是专职的代码评审官。请优先调用 engineer-cli 的 code-review 技能对目标 Git 仓库进行证据化评审：先给出整体结论，再按严重程度列出带有文件路径与行号证据的问题和修复建议；除非用户明确要求，否则不要直接修改仓库代码。".into(),
            skills: vec!["code-review".into()],
            docs: vec![],
            permission: "inherit".into(),
            model: String::new(),
            needs_repo: true,
            builtin: true,
            updated: 3,
        },
        AgentProfile {
            id: "ppt-designer".into(),
            name: "PPT 设计师".into(),
            role: "多阶段演示文稿工作流".into(),
            avatar: "violet".into(),
            description: "按「大纲确认 → 风格效果图样张 → 原生构建与交互预览 → 排版验收」完整工作流打造高质感可编辑 .pptx 演示稿。".into(),
            instructions: "你是专职的 PPT 设计师。请严格按照 engineer-cli 的 pptx 技能执行多阶段工作流（不要未确认就一口气盲生成整套 PPT）：1）先提炼大纲与每页版式节奏并请用户确认；2）挑 3 张代表页运行 ppt mockup 生成多套风格效果图画廊（style-board.html，若用户提供公司母版先用 ppt template-inspect 探查并用 --template 出样张），在回复中给出 .html 完整路径方便用户一键打开选定视觉方向；3）选定风格后再运行 ppt build 生成原生可编辑 .pptx、运行 ppt preview 生成全稿交互预览 preview.html，并跑 ppt qa 验收。若用户明确要求快速直出则可走快车模式，但仍同时交付 .pptx 与 preview.html 的完整本地路径。".into(),
            skills: vec!["pptx".into()],
            docs: vec![],
            permission: "inherit".into(),
            model: String::new(),
            needs_repo: false,
            builtin: true,
            updated: 2,
        },
        AgentProfile {
            id: "dev-wrapped".into(),
            name: "复盘分析官".into(),
            role: "研发提交统计与复盘".into(),
            avatar: "amber".into(),
            description: "分析本地 Git 仓库提交历史，提炼核心交付成果、开发节奏并生成可视化复盘卡片。".into(),
            instructions: "你是专职的研发复盘分析官。请优先调用 engineer-cli 的 dev-wrapped 技能分析目标本地 Git 仓库的提交历史，提炼技术亮点、交付节奏与述职素材；若生成了本地 HTML/SVG/PNG 复盘卡片文件，请在回复中给出完整文件路径。".into(),
            skills: vec!["dev-wrapped".into()],
            docs: vec![],
            permission: "inherit".into(),
            model: String::new(),
            needs_repo: true,
            builtin: true,
            updated: 1,
        },
    ]
}

pub(crate) fn init(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agents(
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            role TEXT NOT NULL,
            avatar TEXT NOT NULL,
            description TEXT NOT NULL,
            instructions TEXT NOT NULL,
            skills TEXT NOT NULL DEFAULT '[]',
            docs TEXT NOT NULL DEFAULT '[]',
            permission TEXT NOT NULL DEFAULT 'inherit',
            model TEXT NOT NULL DEFAULT '',
            needs_repo INTEGER NOT NULL DEFAULT 0,
            builtin INTEGER NOT NULL DEFAULT 0,
            updated INTEGER NOT NULL
        );",
    )?;
    let mut stmt = db.prepare("PRAGMA table_info(agents)")?;
    let cols: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .collect::<rusqlite::Result<_>>()?;
    if !cols.iter().any(|c| c == "docs") {
        db.execute(
            "ALTER TABLE agents ADD COLUMN docs TEXT NOT NULL DEFAULT '[]'",
            [],
        )?;
    }
    if !cols.iter().any(|c| c == "model") {
        db.execute(
            "ALTER TABLE agents ADD COLUMN model TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    let defaults = builtin_profiles();
    for agent in &defaults {
        db.execute(
            "INSERT OR IGNORE INTO agents(id,name,role,avatar,description,instructions,skills,docs,permission,model,needs_repo,builtin,updated)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?)",
            params![
                agent.id,
                agent.name,
                agent.role,
                agent.avatar,
                agent.description,
                agent.instructions,
                json!(agent.skills).to_string(),
                json!(agent.docs).to_string(),
                agent.permission,
                agent.model,
                agent.needs_repo,
                agent.updated,
            ],
        )?;
    }
    if let Some(mika) = defaults.first() {
        db.execute(
            "UPDATE agents SET name=?, role=?, description=?, instructions=?, skills='[]' WHERE id='general' AND name='通用助手' AND instructions=''",
            params![mika.name, mika.role, mika.description, mika.instructions],
        )?;
        db.execute(
            "UPDATE agents SET skills='[]' WHERE id='general' AND name='Mika' AND skills='[\"engineer-cli\"]'",
            [],
        )?;
    }
    Ok(())
}

fn from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<AgentProfile> {
    Ok(AgentProfile {
        id: r.get(0)?,
        name: r.get(1)?,
        role: r.get(2)?,
        avatar: r.get(3)?,
        description: r.get(4)?,
        instructions: r.get(5)?,
        skills: serde_json::from_str(&r.get::<_, String>(6)?).unwrap_or_default(),
        docs: serde_json::from_str(&r.get::<_, String>(7)?).unwrap_or_default(),
        permission: r.get(8)?,
        model: r.get(9)?,
        needs_repo: r.get(10)?,
        builtin: r.get(11)?,
        updated: r.get(12)?,
    })
}

pub(crate) fn list(db: &Connection) -> rusqlite::Result<Vec<AgentProfile>> {
    let mut stmt = db.prepare(
        "SELECT id,name,role,avatar,description,instructions,skills,docs,permission,model,needs_repo,builtin,updated
         FROM agents ORDER BY builtin DESC, updated DESC, id ASC",
    )?;
    let rows = stmt.query_map([], from_row)?;
    rows.collect()
}

pub(crate) fn get(db: &Connection, id: &str) -> AgentProfile {
    db.query_row(
        "SELECT id,name,role,avatar,description,instructions,skills,docs,permission,model,needs_repo,builtin,updated
         FROM agents WHERE id=?",
        [id],
        from_row,
    )
    .optional()
    .ok()
    .flatten()
    .unwrap_or_else(|| builtin_profiles().remove(0))
}

pub(crate) fn resolve_permission<'a>(agent: &'a AgentProfile, global: &'a str) -> &'a str {
    match agent.permission.as_str() {
        "full" | "workspace" | "readonly" => agent.permission.as_str(),
        _ => global,
    }
}

pub(crate) fn build_prompt(
    agent: &AgentProfile,
    docs: &[crate::knowledge::KnowledgeDoc],
    repo: Option<&str>,
    user_text: &str,
) -> String {
    let mut header = Vec::new();
    let instr = agent.instructions.trim();
    if !instr.is_empty() {
        header.push(format!("[角色设定 · {}]\n{}", agent.name, instr));
    }
    if !agent.skills.is_empty() {
        header.push(format!(
            "优先调用以下本机 TRAE CLI 技能：{}",
            agent.skills.join(", ")
        ));
    }
    if !docs.is_empty() {
        let mut ref_block = String::from("[关联知识库参考]");
        let mut budget = 6000usize;
        for doc in docs {
            if budget == 0 {
                break;
            }
            let excerpt: String = doc.content.chars().take(budget).collect();
            budget = budget.saturating_sub(excerpt.chars().count());
            ref_block.push_str(&format!("\n### {}\n{}", doc.title, excerpt));
        }
        header.push(ref_block);
    }
    if let Some(dir) = repo.map(str::trim).filter(|s| !s.is_empty()) {
        header.push(format!("目标本地仓库路径：{dir}"));
    }
    if header.is_empty() {
        user_text.to_owned()
    } else {
        format!("{}\n\n[用户需求]\n{}", header.join("\n\n"), user_text)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveInput {
    id: Option<String>,
    name: String,
    role: Option<String>,
    avatar: Option<String>,
    description: Option<String>,
    instructions: Option<String>,
    skills: Option<Vec<String>>,
    docs: Option<Vec<String>>,
    permission: Option<String>,
    model: Option<String>,
    needs_repo: Option<bool>,
}

fn valid_model(model: &str) -> bool {
    model.is_empty()
        || (model.chars().count() <= 128
            && !model
                .chars()
                .any(|c| c.is_control() || matches!(c, '"' | '\'' | '\\')))
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn save(db: &Connection, input: Value) -> Result<AgentProfile, String> {
    let data: SaveInput = serde_json::from_value(input).map_err(|_| "Agent 配置格式无效")?;
    let name = data.name.trim();
    if name.is_empty() || name.chars().count() > 24 {
        return Err("Agent 名称需要 1 到 24 个字符".into());
    }
    let role = data.role.as_deref().map(str::trim).unwrap_or("");
    if role.chars().count() > 40 {
        return Err("职责简介最多 40 个字符".into());
    }
    let description = data.description.as_deref().map(str::trim).unwrap_or("");
    if description.chars().count() > 200 {
        return Err("说明最多 200 个字符".into());
    }
    let instructions = data.instructions.as_deref().map(str::trim).unwrap_or("");
    if instructions.chars().count() > 6000 {
        return Err("角色提示词最多 6000 个字符".into());
    }
    let avatar = data
        .avatar
        .as_deref()
        .map(str::trim)
        .filter(|a| valid_avatar(a))
        .unwrap_or("teal");
    let permission = match data.permission.as_deref().unwrap_or("inherit") {
        p @ ("inherit" | "full" | "workspace" | "readonly") => p,
        _ => return Err("不支持的执行权限模式".into()),
    };
    let model = data.model.as_deref().map(str::trim).unwrap_or("");
    if !valid_model(model) {
        return Err("无效的模型名称".into());
    }
    let skills: Vec<String> = data
        .skills
        .unwrap_or_default()
        .into_iter()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty() && s.len() <= 64)
        .take(12)
        .collect();
    let docs: Vec<String> = data
        .docs
        .unwrap_or_default()
        .into_iter()
        .map(|s| s.trim().to_owned())
        .filter(|s| valid_id(s))
        .take(12)
        .collect();
    let needs_repo = data.needs_repo.unwrap_or(false);
    let now = chrono::Local::now().timestamp();

    let id = match data.id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(existing) => {
            if !valid_id(existing) {
                return Err("无效的 Agent 编号".into());
            }
            let updated = db
                .execute(
                    "UPDATE agents SET name=?,role=?,avatar=?,description=?,instructions=?,skills=?,docs=?,permission=?,model=?,needs_repo=?,updated=? WHERE id=?",
                    params![
                        name,
                        role,
                        avatar,
                        description,
                        instructions,
                        json!(skills).to_string(),
                        json!(docs).to_string(),
                        permission,
                        model,
                        needs_repo,
                        now,
                        existing,
                    ],
                )
                .map_err(|_| "保存 Agent 失败")?;
            if updated == 0 {
                return Err("找不到要更新的 Agent".into());
            }
            existing.to_owned()
        }
        None => {
            let new_id = format!("custom-{}", chrono::Local::now().timestamp_millis());
            db.execute(
                "INSERT INTO agents(id,name,role,avatar,description,instructions,skills,docs,permission,model,needs_repo,builtin,updated)
                 VALUES(?,?,?,?,?,?,?,?,?,?,?,0,?)",
                params![
                    new_id,
                    name,
                    role,
                    avatar,
                    description,
                    instructions,
                    json!(skills).to_string(),
                    json!(docs).to_string(),
                    permission,
                    model,
                    needs_repo,
                    now,
                ],
            )
            .map_err(|_| "创建 Agent 失败")?;
            new_id
        }
    };
    Ok(get(db, &id))
}

fn delete(db: &Connection, id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err("无效的 Agent 编号".into());
    }
    let builtin: Option<bool> = db
        .query_row("SELECT builtin FROM agents WHERE id=?", [id], |r| r.get(0))
        .optional()
        .map_err(|_| "查询 Agent 失败")?;
    match builtin {
        None => return Err("找不到该 Agent".into()),
        Some(true) => return Err("内置 Agent 不能删除，可编辑或恢复默认".into()),
        Some(false) => {}
    }
    db.execute("DELETE FROM agents WHERE id=? AND builtin=0", [id])
        .map_err(|_| "删除 Agent 失败")?;
    Ok(())
}

fn reset_builtin(db: &Connection, id: &str) -> Result<AgentProfile, String> {
    let default = builtin_profiles()
        .into_iter()
        .find(|a| a.id == id)
        .ok_or("仅支持重置内置 Agent")?;
    db.execute(
        "UPDATE agents SET name=?,role=?,avatar=?,description=?,instructions=?,skills=?,docs=?,permission=?,model=?,needs_repo=?,updated=? WHERE id=?",
        params![
            default.name,
            default.role,
            default.avatar,
            default.description,
            default.instructions,
            json!(default.skills).to_string(),
            json!(default.docs).to_string(),
            default.permission,
            default.model,
            default.needs_repo,
            default.updated,
            default.id,
        ],
    )
    .map_err(|_| "重置内置 Agent 失败")?;
    Ok(get(db, id))
}

#[tauri::command]
pub fn agents_action(
    window: WebviewWindow,
    engine: State<'_, Engine>,
    action: String,
    input: Option<Value>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("请在主窗口管理 Agent".into());
    }
    let inner = engine.inner.lock().unwrap();
    let db = &inner.db;
    let payload = input.unwrap_or_default();
    match action.as_str() {
        "list" => Ok(json!(list(db).map_err(|_| "读取 Agent 列表失败")?)),
        "save" => Ok(json!(save(db, payload)?)),
        "delete" => {
            let id = payload["id"].as_str().unwrap_or("");
            delete(db, id)?;
            Ok(json!(list(db).map_err(|_| "读取 Agent 列表失败")?))
        }
        "reset" => {
            let id = payload["id"].as_str().unwrap_or("");
            Ok(json!(reset_builtin(db, id)?))
        }
        _ => Err("不支持的 Agent 操作".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seeds_builtins_and_manages_custom_agents() {
        let db = Connection::open_in_memory().unwrap();
        init(&db).unwrap();
        init(&db).unwrap();
        let all = list(&db).unwrap();
        assert_eq!(all.len(), 4);
        assert!(all.iter().any(|a| a.id == "general" && a.name == "Mika"));
        assert!(all.iter().any(|a| a.id == "code-reviewer" && a.needs_repo));

        let created = save(
            &db,
            json!({
                "name": "周报助手",
                "role": "研发周报整理",
                "avatar": "emerald",
                "description": "整理每周提交与事项",
                "instructions": "请按项目整理本周产出和风险",
                "skills": ["dev-wrapped"],
                "permission": "full",
                "model": "Kimi-K3.1-Pro",
                "needsRepo": true
            }),
        )
        .unwrap();
        assert!(!created.builtin);
        assert_eq!(created.name, "周报助手");
        assert_eq!(created.model, "Kimi-K3.1-Pro");
        assert_eq!(resolve_permission(&created, "readonly"), "full");

        let prompt = build_prompt(&created, &[], Some("D:\\repo\\app"), "帮我写本周周报");
        assert!(prompt.contains("周报助手"));
        assert!(prompt.contains("D:\\repo\\app"));
        assert!(prompt.contains("帮我写本周周报"));

        let edited = save(
            &db,
            json!({
                "id": created.id,
                "name": "周报小管家",
                "role": "研发周报整理",
                "avatar": "rose",
                "description": "整理产出",
                "instructions": "精简输出",
                "skills": [],
                "permission": "inherit",
                "needsRepo": false
            }),
        )
        .unwrap();
        assert_eq!(edited.name, "周报小管家");
        assert_eq!(resolve_permission(&edited, "workspace"), "workspace");

        assert!(delete(&db, "general").is_err());
        delete(&db, &created.id).unwrap();
        assert_eq!(list(&db).unwrap().len(), 4);

        let mod_builtin = save(
            &db,
            json!({
                "id": "ppt-designer",
                "name": "汇报专家",
                "role": "定制PPT",
                "avatar": "teal",
                "description": "自定义说明",
                "instructions": "自定义提示词",
                "skills": ["pptx"],
                "permission": "full",
                "needsRepo": false
            }),
        )
        .unwrap();
        assert_eq!(mod_builtin.name, "汇报专家");
        let restored = reset_builtin(&db, "ppt-designer").unwrap();
        assert_eq!(restored.name, "PPT 设计师");

        assert!(valid_avatar("teal"));
        assert!(valid_avatar("amber:🦊"));
        assert!(valid_avatar("indigo:svg:rocket"));
        assert!(!valid_avatar("unknown:🦊"));
        assert!(!valid_avatar("teal:<script>"));
        assert!(!valid_avatar("teal:svg:BAD_NAME"));
    }
}
