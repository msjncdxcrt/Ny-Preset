// Ny Preset 内嵌适配：上游 constants-RJ4jNr01.js 仅重定位随包资源；发行物保留原版目录深度以解析宿主相对导入。
const EXT_ID = 'LittleWhiteBox';
const EXT_FOLDER_ID = 'LittleWhiteBox';
const here = new URL(import.meta.url).pathname;
const match = here.match(/^(.*\/scripts\/extensions\/third-party\/[^/]+\/)dist\/shared\/constants-[^/]+\.js$/);
if (!match) throw new Error('Ny bundled LittleWhiteBox asset base is unavailable');
const extensionFolderPath = decodeURIComponent(match[1]).replace(/^\//, '') + 'vendor/lwb';
export { EXT_ID as n, extensionFolderPath as r, EXT_FOLDER_ID as t };
