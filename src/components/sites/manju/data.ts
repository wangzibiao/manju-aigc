export type VideoCopyPlatform = {
  key: string;
  label: string;
  color: string;
  description: string;
  examples: string[];
};

export const homeNav = [
  { label: "视频文案提取", href: "/console/tools/video_script_reverse" },
  { label: "图片提示词反推", href: "/console/tools/image_prompt" },
  { label: "视频提示词反推", href: "/console/tools/video_prompt" },
  { label: "音频转文案", href: "/console/tools/audio_extract" },
  { label: "文案改写", href: "/console/tools/rewrite" },
  { label: "电商脚本", href: "/console/tools/commerce_script" },
  { label: "生成视频", href: "/console/tools/generate_video" },
  { label: "生成图片", href: "/console/tools/generate_image" },
  { label: "内容广场", href: "/" },
];

export const homeTags = [
  "内容解析",
  "图片提示词",
  "视频提示词",
  "音频转文案",
  "文案改写",
  "电商脚本",
  "视频生成",
  "图片生成",
  "电商图设计",
  "灵感库",
];

export const packages = [
  {
    label: "会员套餐",
    name: "标准套餐",
    desc: "购买后点数可用于解析、改写、图片生成和视频生成。",
    points: "10000 点",
    price: "¥100.00",
  },
  {
    label: "会员套餐",
    name: "体验套餐",
    desc: "购买后点数可用于解析、改写、图片生成和视频生成。",
    points: "1000 点",
    price: "¥10.00",
  },
];

export const homeFeatures = [
  {
    icon: "✦",
    title: "智能解析",
    desc: "把复杂的内容变简单。扔进去，AI 帮你整理、归纳、提炼重点。",
    span: "wide",
  },
  {
    icon: "▧",
    title: "图片解析",
    desc: "一张图胜过千言万语。AI 看懂图片，告诉你风格、构图、配色的秘密。",
    span: "narrow",
  },
  {
    icon: "▤",
    title: "脚本反推",
    desc: "看到好作品想学习，AI 帮你反向拆解，从成品到创作思路一目了然。",
    span: "narrow",
  },
  {
    icon: "▶",
    title: "一键视频",
    desc: "文字变视频，就这么简单。输入想法，AI 帮你剪辑、配音、合成。",
    span: "wide",
  },
  {
    icon: "◇",
    title: "一键图片",
    desc: "描述你的想象，AI 画给你看。风格随你选，创意无限大。",
    span: "narrow",
  },
  {
    icon: "◼",
    title: "电商海报",
    desc: "做电商？海报不用愁。上传商品，AI 帮你设计专业海报。",
    span: "narrow",
  },
];

export const footerColumns = [
  {
    title: "产品",
    items: ["智能解析", "图片解析", "剧本反推", "视频生成", "图片生成", "电商海报"],
  },
  {
    title: "资源",
    items: ["帮助中心", "API 文档", "模板库", "教程视频"],
  },
  {
    title: "公司",
    items: ["关于我们", "加入我们", "联系我们", "合作伙伴"],
  },
  {
    title: "法律",
    items: ["隐私政策", "服务条款", "Cookie 政策"],
  },
];

export const capabilities = [
  { icon: "☁", title: "平台链接解析", desc: "面向主流内容平台，按统一结构输出标题、正文和重点信息。" },
  { icon: "✧", title: "图片内容整理", desc: "上传图片后整理画面主体、商品卖点、场景说明和发布文案。" },
  { icon: "□", title: "视频内容提取", desc: "从视频素材中整理口播、节奏、镜头描述和脚本结构。" },
  { icon: "◇", title: "音频转文案", desc: "将音频口播整理为可阅读、可发布、可归档的文案内容。" },
  { icon: "◌", title: "批量任务处理", desc: "多条链接批量提交，适合素材库建设和竞品内容整理。" },
  { icon: "✓", title: "文案改写优化", desc: "对已有文案做结构优化、卖点强化和表达润色。" },
];

export const workflowSteps = [
  { title: "提交素材", desc: "粘贴平台链接，或上传图片、视频、音频文件。" },
  { title: "解析整理", desc: "系统提取可复用信息，整理为统一文案结构。" },
  { title: "复制复用", desc: "复制标题、正文、卖点、发布引导，进入内容生产流程。" },
];

export const writingSkills = [
  {
    title: "前3秒黄金开场",
    desc: "开头快速说明冲突、利益点或反差，让用户愿意继续看。",
    example: "别再这样做了，很多人都忽略了这个方法。",
  },
  {
    title: "情绪共鸣引发互动",
    desc: "通过真实经历、痛点和结果表达，拉近内容和用户之间的距离。",
    example: "看到这个结果，我才知道之前一直做错了。",
  },
  {
    title: "清晰的内容结构",
    desc: "采用总分总、问题-解决方案、步骤清单等结构，降低阅读成本。",
    example: "今天分享3个技巧，第一、第二、第三。",
  },
  {
    title: "关键词自然布局",
    desc: "在标题、正文和标签中自然出现核心关键词，提高搜索和推荐表现。",
    example: "围绕场景、需求、商品、人群自然展开。",
  },
  {
    title: "明确的行动号召",
    desc: "结尾给出收藏、评论、关注或转发的明确理由。",
    example: "先收藏，下一次需要时直接照着用。",
  },
  {
    title: "故事化叙事方法",
    desc: "用真实经历和前后变化呈现内容，提升说服力和记忆点。",
    example: "一开始我也不信，直到测试后发现结果完全不同。",
  },
];

export const bestPractices = [
  "标题控制在20字以内，突出核心价值",
  "正文前50字放入主要卖点或钩子",
  "多使用短句，提升阅读节奏",
  "合理设置互动点，如提问、投票、话题标签",
  "定期分析数据，沉淀高转化表达",
  "同一素材输出多种文案角度",
];

export const faqItems = [
  { q: "前台和后台地址分别是什么？", a: "前台访问域名根目录，后台访问 /admin/。" },
  {
    q: "没有配置第三方接口能用吗？",
    a: "可以先跑通流程，系统会返回本地模拟结果；配置接口后可替换为真实解析。",
  },
  {
    q: "支持哪些文件？",
    a: "当前支持常见图片、视频、音频和文本文件，大小限制可在后台系统配置中调整。",
  },
];

export const videoCopyPlatforms: VideoCopyPlatform[] = [
  {
    key: "douyin",
    label: "抖音",
    color: "#2f6bff",
    description: "粘贴抖音视频链接，整理标题、口播、镜头节奏、卖点和互动引导。",
    examples: [
      "粘贴一条抖音带货视频链接，拆解开场钩子、卖点和镜头节奏",
      "把这段口播文案整理成分镜脚本，标注景别与字幕重点",
    ],
  },
  {
    key: "xiaohongshu",
    label: "小红书",
    color: "#ef3f5f",
    description: "粘贴小红书视频笔记链接，整理口播、画面描述、标题和种草卖点。",
    examples: [
      "粘贴一条小红书视频笔记链接，整理口播、画面拆解和种草卖点",
      "把这段种草口播整理成可复用的笔记标题与正文结构",
    ],
  },
  {
    key: "kuaishou",
    label: "快手",
    color: "#ff5000",
    description: "粘贴快手视频链接，提取口播文案并整理接地气的卖点与互动引导。",
    examples: [
      "粘贴一条快手带货视频链接，整理口播、卖点和老铁互动话术",
      "把这段快手口播整理成可直接复用的短视频脚本",
    ],
  },
  {
    key: "shipinhao",
    label: "视频号",
    color: "#07c160",
    description: "粘贴视频号链接或直播切片，整理口播、信任背书与转化引导。",
    examples: [
      "粘贴一条视频号视频链接，整理口播、信任背书和转化引导",
      "把这段直播切片口播整理成适合视频号发布的文案",
    ],
  },
  {
    key: "bilibili",
    label: "B站",
    color: "#00a1d6",
    description: "粘贴 B 站视频链接，整理口播、章节结构与互动梗点。",
    examples: [
      "粘贴一条 B 站视频链接，整理口播、章节结构和重点信息",
      "把这段长视频口播整理成带章节的分段文案",
    ],
  },
  {
    key: "weibo",
    label: "微博",
    color: "#e6162d",
    description: "粘贴微博视频链接，提取文案与话题标签，整理传播重点。",
    examples: [
      "粘贴一条微博视频链接，整理口播文案、话题标签和传播重点",
      "把这段微博视频口播整理成适合转发讨论的短文案",
    ],
  },
  {
    key: "tiktok",
    label: "TikTok",
    color: "#111827",
    description: "粘贴 TikTok 视频链接，提取英文口播并整理标题、标签与卖点。",
    examples: [
      "粘贴一条 TikTok 视频链接，提取英文口播并整理标题和标签",
      "把这段英文口播整理成带卖点和行动引导的短视频文案",
    ],
  },
  {
    key: "youtube",
    label: "YouTube",
    color: "#ff0000",
    description: "粘贴 YouTube 视频链接，提取长视频口播并整理章节与要点。",
    examples: [
      "粘贴一条 YouTube 视频链接，提取口播并整理章节结构和要点",
      "把这段长视频口播整理成分段文案和重点摘要",
    ],
  },
];

export const videoCopyUseCases = [
  { title: "爆款脚本复盘", desc: "拆解开场钩子、口播节奏、转场、卖点和互动引导，沉淀可复用结构。" },
  { title: "多平台素材整理", desc: "把抖音、小红书、快手等平台视频统一提取文案，方便归档与二次创作。" },
  { title: "电商内容生产", desc: "将视频口播整理成商品介绍、种草笔记和短视频脚本。" },
  { title: "竞品内容分析", desc: "快速归纳同类账号的表达方式、卖点方向与选题规律。" },
];

export const platforms = videoCopyPlatforms.map((item) => item.label);

export const consoleNav = ["首页", "漫剧视频带货", "内容解析", "解析记录", "生成记录"];

export const consoleTools = [
  { id: "video_script_reverse", label: "视频文案提取", glyph: "▤" },
  { id: "image_prompt", label: "图片提示词反推", glyph: "▧" },
  { id: "video_prompt", label: "视频提示词反推", glyph: "▣" },
  { id: "audio_extract", label: "音频转文案", glyph: "◉" },
  { id: "rewrite", label: "文案改写", glyph: "✎" },
  { id: "generate_video", label: "生成视频", glyph: "▷" },
  { id: "generate_image", label: "生成图片", glyph: "◇" },
  { id: "records", label: "解析记录", glyph: "▤" },
];

export const consoleTemplates = [
  { title: "邵氏风格", count: "4 个项目", image: "/sites/manju/templates/t1.jpg" },
  { title: "扮猪吃虎・逆袭打脸类", count: "3 个项目", image: "/sites/manju/templates/t2.jpg" },
  { title: "新兴脑洞类", count: "5 个项目", image: "/sites/manju/templates/t3.jpg" },
  { title: "金手指・系统外挂类", count: "2 个项目", image: "/sites/manju/templates/t4.jpg" },
  { title: "重生・逆天改命类", count: "1 个项目", image: "/sites/manju/templates/t5.jpg" },
  { title: "穿越・降维打击类", count: "1 个项目", image: "/sites/manju/templates/t6.jpg" },
  { title: "豪门情感・霸总甜虐类", count: "3 个项目", image: "/sites/manju/templates/t7.jpg" },
  { title: "古装・日常生活类", count: "4 个项目", image: "/sites/manju/templates/t8.jpg" },
  { title: "古装・皇室朝廷宫斗类", count: "4 个项目", image: "/sites/manju/templates/t9.jpg" },
  { title: "现代・日常生活类", count: "3 个项目", image: "/sites/manju/templates/t10.jpg" },
];

export const consoleHeroSteps = [
  { title: "选剧情模板", desc: "先选风格，再挑选剧情模板" },
  { title: "上传商品图", desc: "上传商品图并填写卖点" },
  { title: "AI优化剧本", desc: "AI改写剧本生成文案" },
  { title: "生成带货视频", desc: "一键生成带货视频" },
];

export const consoleStats = [
  { glyph: "◴", label: "生成中", value: "0", color: "#f59e0b" },
  { glyph: "✓", label: "已完成", value: "0", color: "#12b76a" },
  { glyph: "×", label: "失败", value: "0", color: "#ef4444" },
  { glyph: "●", label: "剩余点数", value: "0", color: "#3b82f6" },
];
