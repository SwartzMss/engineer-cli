import { useEffect, useRef, useState } from "react";
import {
  AGENT_TONES,
  formatAgentAvatar,
  parseAgentAvatar,
  type AgentAvatar,
  type AgentTone,
} from "./agentsStore";

type IconCategory = "animals" | "roles" | "work" | "minimal";

type IconEntry = {
  value: string;
  label: string;
  keywords: string;
  category: IconCategory;
};

const MINIMAL_SVGS: Record<string, { label: string; keywords: string; render: () => React.ReactNode }> = {
  cat: {
    label: "猫耳",
    keywords: "cat mika 猫 助手",
    render: () => <>
      <path d="M4.2 8.4 5.4 4.2l2.9 2.2h3.4l2.9-2.2 1.2 4.2v4.1a3.3 3.3 0 0 1-3.3 3.3H7.5a3.3 3.3 0 0 1-3.3-3.3V8.4Z" />
      <path d="M7.9 10.8h.01M12.1 10.8h.01M9 13c.6.5 1.4.5 2 0" />
    </>,
  },
  code: {
    label: "代码",
    keywords: "code review dev 代码 评审 开发",
    render: () => <path d="M6.5 6.5 3 10l3.5 3.5M13.5 6.5 17 10l-3.5 3.5M11.2 4.5l-2.4 11" />,
  },
  slides: {
    label: "幻灯片",
    keywords: "ppt slides deck 演示 设计",
    render: () => <><rect x="2.5" y="3.5" width="15" height="10.5" rx="2" /><path d="M10 14v3M6.5 17h7M6 7.5h4.5M6 10.5h8" /></>,
  },
  chart: {
    label: "图表",
    keywords: "chart analytics data 统计 复盘 数据",
    render: () => <path d="M3.5 16.5h13M5.5 13V9.5M10 13V6M14.5 13V4.5" />,
  },
  sparkle: {
    label: "星芒",
    keywords: "sparkle ai magic 智能 星芒",
    render: () => <path d="M10 2.8 11.8 7.8 17 10l-5.2 2.2L10 17.2l-1.8-5L3 10l5.2-2.2L10 2.8Z" />,
  },
  bot: {
    label: "机器人",
    keywords: "bot robot agent 机器人 智能体",
    render: () => <><rect x="3" y="5.5" width="14" height="10.5" rx="2.5" /><path d="M7.5 10.6h.01M12.5 10.6h.01M10 3v2.5" /></>,
  },
  terminal: {
    label: "终端",
    keywords: "terminal cli shell 命令行 终端",
    render: () => <><rect x="2.5" y="3.5" width="15" height="13" rx="2.2" /><path d="M6 8.2 8.6 10.5 6 12.8M10.5 12.8h3.5" /></>,
  },
  shield: {
    label: "安全盾",
    keywords: "shield security audit 安全 巡检 防护",
    render: () => <path d="M10 2.8 16 5.2v4.6c0 3.7-2.6 6.2-6 7.4-3.4-1.2-6-3.7-6-7.4V5.2L10 2.8Z" />,
  },
  rocket: {
    label: "火箭",
    keywords: "rocket launch deploy 发布 部署 加速",
    render: () => <><path d="M11.5 3.5c2.6-.3 4.8.4 5 2.7-.2 2.5-2.1 4.8-4.7 6.5l-2.6-2.6c1.7-2.6 4-4.5 2.3-6.6Z" /><path d="M9.2 10.1 5.6 13.7M6 10.5l-2.2.8 1.4-2.2M11.8 12.7l-.8 2.2 2.2-1.4" /></>,
  },
  book: {
    label: "文档",
    keywords: "book doc wiki 文档 知识 笔记",
    render: () => <><path d="M4 3.5h5.2a2 2 0 0 1 2 2v11a1.6 1.6 0 0 0-1.6-1.6H4V3.5Z" /><path d="M16 3.5h-5.2a2 2 0 0 0-2 2v11a1.6 1.6 0 0 1 1.6-1.6H16V3.5Z" /></>,
  },
  bolt: {
    label: "闪电",
    keywords: "bolt fast auto 闪电 自动化 效率",
    render: () => <path d="M11 2.6 4.8 11h4.6L8.8 17.4 15.2 9h-4.6L11 2.6Z" />,
  },
  cpu: {
    label: "芯片",
    keywords: "cpu chip model 芯片 算力 模型",
    render: () => <><rect x="5.5" y="5.5" width="9" height="9" rx="1.8" /><path d="M8 2.8v2.7M12 2.8v2.7M8 14.5v2.7M12 14.5v2.7M2.8 8h2.7M2.8 12h2.7M14.5 8h2.7M14.5 12h2.7" /></>,
  },
};

const ICON_CATALOG: IconEntry[] = [
  // Animals & Nature
  { value: "🐶", label: "小狗", keywords: "dog shiba puppy 狗 柴犬", category: "animals" },
  { value: "🐱", label: "小猫", keywords: "cat kitty mika 猫 咪", category: "animals" },
  { value: "🦊", label: "狐狸", keywords: "fox 狐狸", category: "animals" },
  { value: "🐺", label: "狼", keywords: "wolf 狼", category: "animals" },
  { value: "🦝", label: "浣熊", keywords: "raccoon 浣熊", category: "animals" },
  { value: "🦁", label: "狮子", keywords: "lion 狮子", category: "animals" },
  { value: "🐯", label: "老虎", keywords: "tiger 老虎", category: "animals" },
  { value: "🦄", label: "独角兽", keywords: "unicorn 独角兽", category: "animals" },
  { value: "🐼", label: "熊猫", keywords: "panda 熊猫", category: "animals" },
  { value: "🐨", label: "考拉", keywords: "koala 考拉", category: "animals" },
  { value: "🐻", label: "小熊", keywords: "bear 熊", category: "animals" },
  { value: "🐰", label: "兔子", keywords: "rabbit bunny 兔", category: "animals" },
  { value: "🐹", label: "仓鼠", keywords: "hamster 仓鼠", category: "animals" },
  { value: "🐭", label: "小鼠", keywords: "mouse 鼠", category: "animals" },
  { value: "🐵", label: "猴子", keywords: "monkey 猴", category: "animals" },
  { value: "🦍", label: "猩猩", keywords: "gorilla 猩猩", category: "animals" },
  { value: "🐷", label: "小猪", keywords: "pig 猪", category: "animals" },
  { value: "🐮", label: "奶牛", keywords: "cow 牛", category: "animals" },
  { value: "🐴", label: "小马", keywords: "horse 马", category: "animals" },
  { value: "🦓", label: "斑马", keywords: "zebra 斑马", category: "animals" },
  { value: "🦌", label: "小鹿", keywords: "deer 鹿", category: "animals" },
  { value: "🦒", label: "长颈鹿", keywords: "giraffe 长颈鹿", category: "animals" },
  { value: "🐘", label: "大象", keywords: "elephant 大象", category: "animals" },
  { value: "🦔", label: "刺猬", keywords: "hedgehog 刺猬", category: "animals" },
  { value: "🦥", label: "树懒", keywords: "sloth 树懒", category: "animals" },
  { value: "🦦", label: "水獭", keywords: "otter 水獭", category: "animals" },
  { value: "🐧", label: "企鹅", keywords: "penguin 企鹅", category: "animals" },
  { value: "🦉", label: "猫头鹰", keywords: "owl 猫头鹰", category: "animals" },
  { value: "🦅", label: "老鹰", keywords: "eagle 鹰", category: "animals" },
  { value: "🦆", label: "小鸭", keywords: "duck 鸭", category: "animals" },
  { value: "🦢", label: "天鹅", keywords: "swan 天鹅", category: "animals" },
  { value: "🦜", label: "鹦鹉", keywords: "parrot 鹦鹉", category: "animals" },
  { value: "🐤", label: "小鸡", keywords: "chick 鸡", category: "animals" },
  { value: "🐸", label: "青蛙", keywords: "frog 青蛙", category: "animals" },
  { value: "🐢", label: "乌龟", keywords: "turtle 龟", category: "animals" },
  { value: "🦖", label: "霸王龙", keywords: "dino t-rex 恐龙", category: "animals" },
  { value: "🦕", label: "腕龙", keywords: "dinosaur 恐龙", category: "animals" },
  { value: "🐲", label: "小龙", keywords: "dragon 龙", category: "animals" },
  { value: "🐙", label: "章鱼", keywords: "octopus 章鱼", category: "animals" },
  { value: "🐳", label: "鲸鱼", keywords: "whale docker 鲸鱼", category: "animals" },
  { value: "🐬", label: "海豚", keywords: "dolphin 海豚", category: "animals" },
  { value: "🦈", label: "鲨鱼", keywords: "shark 鲨鱼", category: "animals" },
  { value: "🦋", label: "蝴蝶", keywords: "butterfly 蝴蝶", category: "animals" },
  { value: "🐝", label: "蜜蜂", keywords: "bee 蜜蜂", category: "animals" },
  { value: "🐞", label: "瓢虫", keywords: "ladybug bug 瓢虫 调试", category: "animals" },
  { value: "🐾", label: "爪印", keywords: "paw 爪印 宠物", category: "animals" },

  // Roles & Characters
  { value: "🤖", label: "机器人", keywords: "robot bot ai 机器人", category: "roles" },
  { value: "👾", label: "像素怪", keywords: "alien arcade 像素 游戏", category: "roles" },
  { value: "🥷", label: "忍者", keywords: "ninja 忍者", category: "roles" },
  { value: "🧙", label: "法师", keywords: "wizard mage 法师 架构", category: "roles" },
  { value: "🧑‍💻", label: "工程师", keywords: "developer coder 程序员 工程师", category: "roles" },
  { value: "👨‍🚀", label: "宇航员", keywords: "astronaut space 宇航员 探索", category: "roles" },
  { value: "🕵️", label: "侦探", keywords: "detective debug 侦探 排查 评审", category: "roles" },
  { value: "🧑‍🎨", label: "设计师", keywords: "artist designer 设计 美术", category: "roles" },
  { value: "🧑‍🔬", label: "研究员", keywords: "scientist research 实验 研究", category: "roles" },
  { value: "🦸", label: "超人", keywords: "hero super 英雄", category: "roles" },
  { value: "👻", label: "小幽灵", keywords: "ghost 幽灵", category: "roles" },
  { value: "👽", label: "外星人", keywords: "alien 外星人", category: "roles" },
  { value: "🧠", label: "最强大脑", keywords: "brain think 思考 大脑", category: "roles" },
  { value: "🧐", label: "审查官", keywords: "monocle review 审查 挑刺", category: "roles" },
  { value: "😎", label: "酷盖", keywords: "cool sunglasses 酷", category: "roles" },
  { value: "🤓", label: "极客", keywords: "nerd geek 极客", category: "roles" },
  { value: "🤩", label: "闪亮", keywords: "star excited 亮点 创意", category: "roles" },
  { value: "🥳", label: "庆祝", keywords: "party 复盘 庆祝", category: "roles" },

  // Engineering & Work
  { value: "💻", label: "笔记本", keywords: "laptop code 电脑 编程", category: "work" },
  { value: "🛠️", label: "工具箱", keywords: "tools build 工具 构建", category: "work" },
  { value: "⚙️", label: "齿轮", keywords: "gear config 配置 系统", category: "work" },
  { value: "🚀", label: "火箭", keywords: "rocket release 发布 上线", category: "work" },
  { value: "⚡", label: "闪电", keywords: "lightning fast 闪电 自动", category: "work" },
  { value: "🔍", label: "搜索", keywords: "search inspect 检索 审查", category: "work" },
  { value: "📊", label: "柱状图", keywords: "chart metrics 统计 复盘", category: "work" },
  { value: "📈", label: "增长曲线", keywords: "trend growth 趋势 性能", category: "work" },
  { value: "📑", label: "文档", keywords: "document spec 文档 方案", category: "work" },
  { value: "📚", label: "知识库", keywords: "books wiki 知识 库", category: "work" },
  { value: "📝", label: "笔记", keywords: "memo note 笔记 写作", category: "work" },
  { value: "🎯", label: "目标", keywords: "target goal 目标 规划", category: "work" },
  { value: "🧪", label: "测试管", keywords: "test lab 测试 实验", category: "work" },
  { value: "🔐", label: "安全锁", keywords: "security lock 安全 权限", category: "work" },
  { value: "🛰️", label: "卫星", keywords: "satellite monitor 监控 巡检", category: "work" },
  { value: "💡", label: "灵感", keywords: "idea light 灵感 建议", category: "work" },
  { value: "🧩", label: "拼图", keywords: "puzzle plugin 插件 模块", category: "work" },
  { value: "🗂️", label: "档案夹", keywords: "folder organize 整理 归档", category: "work" },
  { value: "📅", label: "日程", keywords: "calendar schedule 定时 计划", category: "work" },
  { value: "🧭", label: "指南针", keywords: "compass guide 导航 指南", category: "work" },
  { value: "🔥", label: "热点", keywords: "fire hot 热门 紧急", category: "work" },
  { value: "✨", label: "星光", keywords: "sparkles magic 润色 魔法", category: "work" },
  { value: "🎨", label: "调色盘", keywords: "palette design 设计 ppt", category: "work" },
  { value: "📦", label: "发布包", keywords: "package npm 打包 发布", category: "work" },

  // Minimal Linear SVGs
  ...Object.entries(MINIMAL_SVGS).map(([key, item]) => ({
    value: `svg:${key}`,
    label: item.label,
    keywords: item.keywords,
    category: "minimal" as const,
  })),
];

const CATEGORY_TABS: { id: IconCategory; label: string }[] = [
  { id: "animals", label: "动物" },
  { id: "roles", label: "角色" },
  { id: "work", label: "效率" },
  { id: "minimal", label: "极简" },
];

function defaultSvgKey(id: string): string {
  if (id === "code-reviewer") return "code";
  if (id === "ppt-designer") return "slides";
  if (id === "dev-wrapped") return "chart";
  if (id === "general") return "cat";
  return "sparkle";
}

function renderSvgByKey(key: string) {
  const entry = MINIMAL_SVGS[key] ?? MINIMAL_SVGS.sparkle;
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      {entry.render()}
    </svg>
  );
}

export function AgentGlyph({
  id,
  avatar,
  size = "md",
}: {
  id: string;
  avatar: AgentAvatar;
  size?: "sm" | "md";
}) {
  const { tone, icon } = parseAgentAvatar(avatar);
  const isSvg = !icon || icon.startsWith("svg:");
  const svgKey = icon.startsWith("svg:") ? icon.slice(4) : defaultSvgKey(id);

  return (
    <span className={"ag-avatar tone-" + tone + (size === "sm" ? " sm" : "")} aria-hidden="true">
      {isSvg ? renderSvgByKey(svgKey) : <span className="ag-avatar-emoji">{icon}</span>}
    </span>
  );
}

export function AgentAvatarPicker({
  agentId,
  value,
  disabled,
  onChange,
}: {
  agentId: string;
  value: AgentAvatar;
  disabled?: boolean;
  onChange: (next: AgentAvatar) => void;
}) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<IconCategory>("animals");
  const [query, setQuery] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const { tone, icon } = parseAgentAvatar(value);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    function onDown(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    }
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const q = query.trim().toLowerCase();
  const visibleIcons = q
    ? ICON_CATALOG.filter(
        item =>
          item.label.toLowerCase().includes(q)
          || item.keywords.toLowerCase().includes(q)
          || item.value.includes(q),
      )
    : ICON_CATALOG.filter(item => item.category === category);

  const activeIconValue = icon || `svg:${defaultSvgKey(agentId)}`;

  function pickIcon(nextIcon: string) {
    onChange(formatAgentAvatar(tone, nextIcon));
    setOpen(false);
  }

  function pickTone(nextTone: AgentTone) {
    onChange(formatAgentAvatar(nextTone, icon));
  }

  return (
    <div className="ag-icon-picker-wrap" ref={wrapRef}>
      <button
        type="button"
        className="ag-icon-trigger"
        disabled={disabled}
        title="点击更换智能体图标与底色"
        aria-label="更换智能体图标"
        aria-expanded={open}
        onClick={() => {
          setQuery("");
          setOpen(v => !v);
        }}>
        <AgentGlyph id={agentId} avatar={value} />
      </button>

      {open && (
        <div className="ag-icon-popover" role="dialog" aria-label="选择智能体图标">
          <div className="ag-icon-tabs" role="tablist">
            {CATEGORY_TABS.map(t => (
              <button
                type="button"
                key={t.id}
                role="tab"
                aria-selected={!q && category === t.id}
                onClick={() => {
                  setQuery("");
                  setCategory(t.id);
                }}>
                {t.label}
              </button>
            ))}
          </div>

          <div className="ag-icon-search-row">
            <input
              ref={searchRef}
              type="search"
              className="ag-icon-search"
              placeholder="搜索图标，如 狐狸 / 猫 / 火箭 / code…"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </div>

          <div className="ag-icon-grid">
            {visibleIcons.length === 0 ? (
              <div className="ag-icon-empty">未找到匹配的图标</div>
            ) : (
              visibleIcons.map(item => {
                const selected = activeIconValue === item.value;
                const isSvg = item.value.startsWith("svg:");
                return (
                  <button
                    type="button"
                    key={item.value}
                    className={"ag-icon-cell" + (selected ? " is-selected" : "")}
                    title={item.label}
                    aria-label={item.label}
                    aria-pressed={selected}
                    onClick={() => pickIcon(item.value)}>
                    {isSvg ? renderSvgByKey(item.value.slice(4)) : (
                      <span className="ag-icon-cell-emoji">{item.value}</span>
                    )}
                  </button>
                );
              })
            )}
          </div>

          <div className="ag-icon-tones" role="group" aria-label="选择背景底色">
            <span>底色</span>
            <div className="ag-icon-tone-dots">
              {AGENT_TONES.map(t => (
                <button
                  type="button"
                  key={t.id}
                  className={"ag-tone-dot tone-" + t.id + (tone === t.id ? " is-active" : "")}
                  title={t.label}
                  aria-label={t.label}
                  aria-pressed={tone === t.id}
                  onClick={() => pickTone(t.id)}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
