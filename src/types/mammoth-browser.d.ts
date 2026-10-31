/**
 * Типы для официального браузерного бандла mammoth: у UMD-сборки
 * `mammoth/mammoth.browser.js` собственных .d.ts нет, а пакетный main
 * (`./lib/index.js`) собран под Node и в вебвью не годится.
 */
declare module "mammoth/mammoth.browser.js" {
  interface MammothMessage {
    type: string;
    message: string;
  }
  interface ExtractRawTextResult {
    value: string;
    messages: MammothMessage[];
  }
  const mammoth: {
    extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<ExtractRawTextResult>;
  };
  export default mammoth;
}
