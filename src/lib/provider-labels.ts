const PROVIDER_VENDOR_LABELS: Record<string, string> = {
  qwen: "阿里云百炼",
  dashscope_paraformer: "阿里云百炼",
  aliyun_pixverse: "阿里云百炼",
  aliyun_wan: "阿里云百炼",
  aliyun_qwen_tts: "阿里云百炼",
  aliyun_cosyvoice: "阿里云百炼",
  duomi_gpt: "多米",
  duomi_grok: "多米",
  duomi_jimeng: "多米",
  monster_jimeng: "Monster",
  meaicc_jimeng: "MEAI",
  deepseek: "DeepSeek",
  ifphp_parse: "ifphp",
  openai_tts: "OpenAI 兼容",
  local: "本地模拟",
};

export const API_SCENE_LABELS: Record<string, string> = {
  vision_analyze: "视觉理解",
  asr_transcribe: "音频转写",
  copy_generate: "文案生成",
  link_parse: "链接解析",
  video_generate: "视频生成",
  video_generate_jimeng: "视频生成（即梦）",
  image_generate: "图片生成",
  tts_generate: "语音合成",
};

export function vendorLabelForProvider(provider: string): string {
  const key = provider.trim();
  if (!key) return "未指定厂商";
  return PROVIDER_VENDOR_LABELS[key] ?? key;
}

export function apiSceneLabel(scene: string): string {
  const key = scene.trim();
  if (!key) return "未指定场景";
  return API_SCENE_LABELS[key] ?? key;
}
