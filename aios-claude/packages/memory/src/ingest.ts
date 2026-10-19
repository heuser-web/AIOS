export interface MarkdownChunk {
  heading: string;
  text: string;
  startLine: number;
  endLine: number;
}

/**
 * Splits markdown into retrieval-sized chunks that keep their heading and exact
 * 1-based line span, so every archival hit can be cited as `path:line`.
 */
export function chunkMarkdown(source: string, maxChars = 900): MarkdownChunk[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const chunks: MarkdownChunk[] = [];
  let heading = '';
  let buffer: string[] = [];
  let start = 0;
  let end = 0;
  let inFence = false;

  const flush = () => {
    const leadingBlank = buffer.findIndex((l) => l.trim() !== '');
    const text = buffer.join('\n').trim();
    if (leadingBlank >= 0 && text.replace(/[#>*`|\-\s]/g, '').length >= 24) {
      chunks.push({ heading, text, startLine: start + leadingBlank, endLine: end });
    }
    buffer = [];
  };

  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    const line = raw.replace(/<!--.*?-->/g, '');
    if (/^\s*```/.test(line)) inFence = !inFence;
    const headingMatch = !inFence ? /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line) : null;
    if (headingMatch) {
      flush();
      heading = headingMatch[2] ?? '';
      start = lineNo;
      end = lineNo;
      buffer.push(line);
      return;
    }
    if (buffer.length === 0) start = lineNo;
    const projected = buffer.join('\n').length + line.length + 1;
    if (projected > maxChars && buffer.length > 0 && !inFence && line.trim() === '') {
      end = lineNo - 1;
      flush();
      return;
    }
    if (projected > maxChars * 1.6 && buffer.length > 0) {
      flush();
      start = lineNo;
    }
    buffer.push(line);
    end = lineNo;
  });
  flush();
  return chunks;
}
