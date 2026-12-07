import type { AppLanguage } from "./types";

const EN_DICT: Record<string, string> = {
  "首页": "Home",
  "浏览": "Browse",
  "传输": "Transfer",
  "设置": "Settings",
  "最近的文件": "Recent Files",
  "文件分类": "Categories",
  "本机存储": "Internal",
  "外部驱动器": "External Drives",
  "扫码互传": "Scan QR",
  "已配对设备": "Paired Devices",
  "传输队列": "Active Queue",
  "传输历史": "History",
  "外观": "Appearance",
  "浏览与行为": "Browsing & Behavior",
  "搜索设置": "Search",
  "跨端传输与 P2P 打洞": "Transfer & P2P Hole-Punch",
  "外接存储与权限": "External Storage & Permissions",
  "语言与关于": "Language & About",
  "搜索本机与外接驱动器文件…": "Search local & external files…",
  "相册": "Photos",
  "视频": "Videos",
  "音频": "Audio",
  "文档": "Docs",
  "安装包": "APKs",
  "下载": "Downloads",
  "压缩包": "Archives",
  "恢复默认设置": "Reset Defaults",
};

export function tr(zhText: string, lang: AppLanguage): string {
  if (lang === "zh-CN") return zhText;
  return EN_DICT[zhText] ?? zhText;
}
