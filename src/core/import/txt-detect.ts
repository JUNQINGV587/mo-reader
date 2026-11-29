/**
 * TXT 目录行的内置判断。单独成文件，客户端做规则试切时不必把 iconv 打进包里。
 */
export const CHAPTER_RE =
  /^(?:第[0-9零一二三四五六七八九十百千万两]+[章回节集部篇][^\n]{0,40}|序章[^\n]{0,40}|楔子[^\n]{0,40}|引子[^\n]{0,40}|前言[^\n]{0,40}|后记[^\n]{0,40}|尾声[^\n]{0,40}|番外[^\n]{0,40})$/

export const VOLUME_RE = /^第[0-9零一二三四五六七八九十百千万两]+[卷部篇]/

export function isBuiltinTxtTocLine(line: string): boolean {
  return CHAPTER_RE.test(line) || VOLUME_RE.test(line)
}
