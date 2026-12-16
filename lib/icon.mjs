// 插件图标：移动云盘风格（蓝底 + 云 + 上传箭头），SVG → data URI
// magpie 的 auth.icon 接受 data URI；限制 1MB，这个只有几百字节。
const SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">',
  '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">',
  '<stop offset="0" stop-color="#3aa0ff"/><stop offset="1" stop-color="#1668d6"/>',
  '</linearGradient></defs>',
  '<rect width="64" height="64" rx="14" fill="url(#g)"/>',
  // 云
  '<path d="M20 42h24a8 8 0 0 0 1.2-15.9 12 12 0 0 0-22.7-2.6A8.5 8.5 0 0 0 20 42z" fill="#fff" opacity=".95"/>',
  // 上传箭头
  '<path d="M32 46V30" stroke="#1668d6" stroke-width="4" stroke-linecap="round"/>',
  '<path d="M25 36l7-7 7 7" stroke="#1668d6" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  '</svg>',
].join('')

export const icon = 'data:image/svg+xml;base64,' + Buffer.from(SVG, 'utf8').toString('base64')
