import mammoth from 'mammoth';
import { QuizQuestionPublic } from '../game/types';

export interface ParsedWordQuestion {
  tempId: string;
  number: number;
  prompt: string;
  options: string[];
  correctIndex: number;
  subject: string;
  warning?: string;
}

export interface WordParseResult {
  questions: ParsedWordQuestion[];
  warnings: string[];
}

interface DocLine {
  text: string;
  isBold: boolean;
  /** Numbered list item index from Word auto-numbering (<ol><li>) at top level */
  olNumber?: number;
  /** True when inside a nested <ol> or <ul> below a question item */
  isNestedListItem?: boolean;
}

const LETTER_TO_IDX: Record<string, number> = {
  A: 0,
  B: 1,
  C: 2,
  D: 3,
  E: 4,
};

function cleanText(s: string): string {
  return s
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function getDirectBoldFlag(el: HTMLElement): boolean {
  const boldEl = el.querySelector('strong, b');
  const full = cleanText(el.textContent ?? '');
  const boldText = cleanText(boldEl?.textContent ?? '');
  return Boolean(boldEl && full.length > 0 && boldText.length >= Math.min(2, full.length * 0.4));
}

function pushElementParagraphs(el: HTMLElement, out: DocLine[], meta?: Partial<DocLine>): void {
  const innerHtml = el.innerHTML.replace(/<br\s*\/?>/gi, '\n');
  const parts = innerHtml.split('\n');
  const tmpDoc = el.ownerDocument;
  parts.forEach((part, i) => {
    const tmp = tmpDoc.createElement('div');
    tmp.innerHTML = part;
    const text = cleanText(tmp.textContent ?? '');
    if (!text) return;
    out.push({
      text,
      isBold: getDirectBoldFlag(tmp),
      olNumber: i === 0 ? meta?.olNumber : undefined,
      isNestedListItem: meta?.isNestedListItem,
    });
  });
}

/**
 * Walk mammoth HTML preserving Word auto-numbering (<ol><li>) and nested option lists.
 * Also handles regular paragraphs, tables, and manual numbering ("1. ...").
 */
function htmlToStructuredLines(html: string): DocLine[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const lines: DocLine[] = [];
  let runningOlNum = 0;
  let inKeySection = false;

  const isKeyHeader = (t: string) =>
    /^(?:kunci\s+jawaban|kunci|answer\s*key)\s*:?$/i.test(cleanText(t));

  const walkNode = (node: ChildNode, depth: number) => {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'ol') {
      const startAttr = Number(el.getAttribute('start') || '1');
      let listCounter = Number.isFinite(startAttr) && startAttr > 0 ? startAttr : 1;
      // Top-level ordered list after "kunci jawaban" restarts numbering from 1 if start attr omitted
      if (depth === 0 && !el.hasAttribute('start') && inKeySection) {
        runningOlNum = 0;
      }

      Array.from(el.children).forEach((child) => {
        if (child.tagName.toLowerCase() !== 'li') return;
        const li = child as HTMLElement;

        // Clone li without nested lists to extract this item's own text
        const clone = li.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('ol, ul').forEach((n) => n.remove());
        const itemText = cleanText(clone.textContent ?? '');

        if (depth === 0) {
          if (isKeyHeader(itemText)) {
            inKeySection = true;
            runningOlNum = 0;
          } else {
            const num = el.hasAttribute('start') ? listCounter : ++runningOlNum;
            listCounter++;
            if (itemText) {
              pushElementParagraphs(clone, lines, { olNumber: num });
            }
          }
        } else {
          // Nested list item -> option (a/b/c/d/e)
          if (itemText) {
            pushElementParagraphs(clone, lines, { isNestedListItem: true });
          }
        }

        // Now walk any nested lists inside this <li>
        Array.from(li.children).forEach((sub) => {
          const st = sub.tagName.toLowerCase();
          if (st === 'ol' || st === 'ul') {
            walkNode(sub, depth + 1);
          }
        });
      });
      return;
    }

    if (tag === 'ul') {
      Array.from(el.children).forEach((child) => {
        if (child.tagName.toLowerCase() !== 'li') return;
        const li = child as HTMLElement;
        const clone = li.cloneNode(true) as HTMLElement;
        clone.querySelectorAll('ol, ul').forEach((n) => n.remove());
        if (cleanText(clone.textContent ?? '')) {
          pushElementParagraphs(clone, lines, { isNestedListItem: depth > 0 });
        }
        Array.from(li.children).forEach((sub) => {
          const st = sub.tagName.toLowerCase();
          if (st === 'ol' || st === 'ul') walkNode(sub, depth + 1);
        });
      });
      return;
    }

    if (tag === 'p' || tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5') {
      const txt = cleanText(el.textContent ?? '');
      if (isKeyHeader(txt)) {
        inKeySection = true;
        runningOlNum = 0;
      }
      pushElementParagraphs(el, lines);
      return;
    }

    if (tag === 'table') {
      el.querySelectorAll('tr').forEach((tr) => {
        const txt = cleanText(tr.textContent ?? '');
        if (!txt) return;
        // Support 2-column table key format: | 1 | A | or | 1. | a |
        const cells = Array.from(tr.querySelectorAll('td, th')).map((c) => cleanText(c.textContent ?? '')).filter(Boolean);
        if (inKeySection && cells.length >= 2) {
          for (let i = 0; i + 1 < cells.length; i += 2) {
            lines.push({ text: `${cells[i]}. ${cells[i + 1]}`, isBold: false });
          }
        } else {
          lines.push({ text: txt, isBold: getDirectBoldFlag(tr as HTMLElement) });
        }
      });
      return;
    }

    Array.from(el.childNodes).forEach((child) => walkNode(child, depth));
  };

  Array.from(doc.body.childNodes).forEach((child) => walkNode(child, 0));
  return lines;
}

function isKeySeparator(text: string): boolean {
  const cleaned = cleanText(text).replace(/[-_=*#]/g, '').trim();
  return /^(?:kunci\s+jawaban|kunci|answer\s*key)\s*:?$/i.test(cleaned);
}

/**
 * Split document lines into question lines and bottom vertical answer key map:
 * Example key section:
 *   Kunci Jawaban
 *   1. a
 *   2. c
 *   3. b
 * Also handles Word auto-numbered lists where text is just "a", "c", "b" with olNumber.
 */
function parseVerticalAnswerKeys(keyLines: DocLine[]): Map<number, number> {
  const map = new Map<number, number>();
  let fallbackIdx = 1;

  for (const line of keyLines) {
    const t = cleanText(line.text);
    if (!t) continue;

    // Pattern 1: "1. a", "1) c", "1 - b", "1: d", "1 a"
    const numbered = t.match(/^(\d+)\s*(?:[.)\-:=]|\s)\s*\(?([A-Ea-e])\)?(?:\b|\.|$)/);
    if (numbered) {
      const qNum = Number(numbered[1]);
      const idx = LETTER_TO_IDX[numbered[2].toUpperCase()];
      if (qNum > 0 && idx !== undefined) {
        map.set(qNum, idx);
        fallbackIdx = qNum + 1;
        continue;
      }
    }

    // Pattern 2: Word auto-numbered list item containing just "a", "b", "c", "d", "e"
    const single = t.match(/^\(?([A-Ea-e])\)?\.?$/);
    if (single) {
      const idx = LETTER_TO_IDX[single[1].toUpperCase()];
      if (idx !== undefined) {
        const qNum = line.olNumber && line.olNumber > 0 ? line.olNumber : fallbackIdx;
        map.set(qNum, idx);
        fallbackIdx = qNum + 1;
      }
    }
  }

  return map;
}

function stripOptionPrefix(raw: string): { letterIdx: number | null; text: string; star: boolean } {
  let star = false;
  let s = cleanText(raw);
  if (s.startsWith('*')) {
    star = true;
    s = cleanText(s.slice(1));
  }
  const m = s.match(/^([A-Ea-e])\s*[\.)\]]\s*(.+)$/);
  if (m) {
    let optText = cleanText(m[2]);
    if (optText.endsWith('*')) {
      star = true;
      optText = cleanText(optText.slice(0, -1));
    }
    return {
      letterIdx: LETTER_TO_IDX[m[1].toUpperCase()] ?? null,
      text: optText,
      star,
    };
  }
  if (s.endsWith('*')) {
    star = true;
    s = cleanText(s.slice(0, -1));
  }
  return { letterIdx: null, text: s, star };
}

export function parseWordLines(
  allLines: DocLine[],
  defaultSubject: string
): WordParseResult {
  const warnings: string[] = [];

  // 1. Find bottom "kunci jawaban" separator
  let keySplitIdx = -1;
  for (let i = allLines.length - 1; i >= 0; i--) {
    if (isKeySeparator(allLines[i].text)) {
      keySplitIdx = i;
      break;
    }
  }

  const questionLines = keySplitIdx >= 0 ? allLines.slice(0, keySplitIdx) : allLines;
  const keyLines = keySplitIdx >= 0 ? allLines.slice(keySplitIdx + 1) : [];
  const verticalKeys = parseVerticalAnswerKeys(keyLines);

  if (keySplitIdx === -1) {
    warnings.push(
      'Bagian pemisah "kunci jawaban" tidak ditemukan di bagian bawah dokumen. Pastikan Anda menulis "Kunci Jawaban" lalu daftar vertikal (1. a, 2. c, dst).'
    );
  }

  // 2. Parse numbered questions and 4-5 options below each
  const questions: ParsedWordQuestion[] = [];
  let curNumber = 0;
  let curPrompt = '';
  let curOptions: string[] = [];
  let curInlineKey = -1;
  let curSubject = defaultSubject || 'Umum';
  let qAutoSeq = 0;

  const flush = () => {
    const prompt = cleanText(curPrompt);
    if (!prompt && curOptions.length === 0) return;

    if (!prompt) {
      warnings.push('Ada blok pilihan ganda tanpa teks pertanyaan yang dilewati.');
    } else if (curOptions.length < 2) {
      warnings.push(`Soal ${curNumber || qAutoSeq + 1} ("${prompt.slice(0, 35)}...") dilewati karena opsi kurang dari 2.`);
    } else {
      const qNum = curNumber > 0 ? curNumber : ++qAutoSeq;
      const slicedOpts = curOptions.slice(0, 5); // Max 5 options (A-E)

      let keyIdx = -1;
      if (verticalKeys.has(qNum)) {
        keyIdx = verticalKeys.get(qNum)!;
      } else if (curInlineKey >= 0) {
        keyIdx = curInlineKey;
      }

      const validKey = keyIdx >= 0 && keyIdx < slicedOpts.length;
      questions.push({
        tempId: `w_${Date.now().toString(36)}_${qNum}`,
        number: qNum,
        prompt,
        options: slicedOpts,
        correctIndex: validKey ? keyIdx : 0,
        subject: curSubject,
        warning: validKey
          ? undefined
          : `Kunci jawaban untuk soal nomor ${qNum} tidak ditemukan/melebihi jumlah opsi — silakan pilih manual.`,
      });
    }

    curNumber = 0;
    curPrompt = '';
    curOptions = [];
    curInlineKey = -1;
    curSubject = defaultSubject || 'Umum';
  };

  for (let i = 0; i < questionLines.length; i++) {
    const line = questionLines[i];
    const txt = cleanText(line.text);
    if (!txt) continue;

    // Optional inline key fallback ("Jawaban: B" / "Kunci: C")
    const inlineKeyMatch = txt.match(/^(?:kunci(?:\s+jawaban)?|jawaban|jawab|answer)\s*[:=-]\s*\(?([A-Ea-e])\)?(?:\b|$|\.)/i);
    if (inlineKeyMatch && curPrompt) {
      curInlineKey = LETTER_TO_IDX[inlineKeyMatch[1].toUpperCase()] ?? -1;
      continue;
    }

    // Detect explicit question start: manual numbering ("1. ...", "1) ...", "Soal 1: ...") OR Word auto-number (<ol><li>)
    const manualNumMatch = txt.match(/^(?:soal\s+(\d+)\s*[:.)-]|(\d+)\s*[\.)])\s*(.+)$/i);
    if (manualNumMatch || (line.olNumber && line.olNumber > 0)) {
      if (curPrompt || curOptions.length > 0) {
        flush();
      }
      if (manualNumMatch) {
        curNumber = Number(manualNumMatch[1] || manualNumMatch[2]);
        let body = cleanText(manualNumMatch[3]);
        const subjMatch = body.match(/^\[([^\]]{2,30})\]\s*(.+)$/);
        if (subjMatch) {
          curSubject = cleanText(subjMatch[1]);
          body = cleanText(subjMatch[2]);
        }
        curPrompt = body;
      } else {
        curNumber = line.olNumber!;
        let body = txt;
        const subjMatch = body.match(/^\[([^\]]{2,30})\]\s*(.+)$/);
        if (subjMatch) {
          curSubject = cleanText(subjMatch[1]);
          body = cleanText(subjMatch[2]);
        }
        curPrompt = body;
      }
      qAutoSeq = Math.max(qAutoSeq, curNumber);
      continue;
    }

    // Detect option line: nested Word list item OR explicit A.-E. prefix
    if (line.isNestedListItem) {
      const parsed = stripOptionPrefix(txt);
      if (parsed.text) {
        curOptions.push(parsed.text);
        if ((parsed.star || line.isBold) && curInlineKey === -1) {
          curInlineKey = curOptions.length - 1;
        }
      }
      continue;
    }

    const optMatch = txt.match(/^(\*)?\s*([A-Ea-e])\s*[\.)\]]\s*(.+)$/);
    if (optMatch && (curPrompt.length > 0 || curOptions.length > 0)) {
      const parsed = stripOptionPrefix(txt);
      if (parsed.text) {
        if (parsed.letterIdx !== null && parsed.letterIdx < curOptions.length) {
          curOptions[parsed.letterIdx] = parsed.text;
        } else {
          curOptions.push(parsed.text);
        }
        if ((parsed.star || line.isBold) && curInlineKey === -1) {
          curInlineKey = curOptions.length - 1;
        }
        continue;
      }
    }

    // If question already has a prompt and looks like plain unprefixed options (e.g. 4-5 short lines directly beneath a question)
    if (curPrompt && curOptions.length < 5) {
      // Peek ahead: if it's already collecting options OR this line is short & non-blank, treat as option if remaining lines before next question <= 5
      if (curOptions.length > 0) {
        curOptions.push(txt);
        if (line.isBold && curInlineKey === -1) curInlineKey = curOptions.length - 1;
      } else {
        // Count plain lines until next numbered question
        let plainCount = 0;
        for (let k = i; k < questionLines.length; k++) {
          const kt = cleanText(questionLines[k].text);
          if (!kt) continue;
          if (
            questionLines[k].olNumber ||
            /^(?:soal\s+\d+\s*[:.)-]|(\d+)\s*[\.)])\s+/i.test(kt) ||
            /^[A-Ea-e]\s*[\.)\]]\s+/.test(kt)
          ) {
            break;
          }
          plainCount++;
        }
        if (plainCount >= 4 && plainCount <= 5) {
          curOptions.push(txt);
          if (line.isBold && curInlineKey === -1) curInlineKey = 0;
        } else {
          curPrompt = cleanText(`${curPrompt} ${txt}`);
        }
      }
      continue;
    }

    if (curPrompt) {
      curPrompt = cleanText(`${curPrompt} ${txt}`);
    }
  }

  flush();

  if (keySplitIdx >= 0 && verticalKeys.size === 0) {
    warnings.push('Bagian "kunci jawaban" ditemukan, tetapi format nomor vertikal (mis. "1. a") tidak terbaca.');
  }

  return { questions, warnings };
}

export async function parseDocxFile(
  file: File,
  defaultSubject: string
): Promise<WordParseResult> {
  const arrayBuffer = await file.arrayBuffer();
  const res = await mammoth.convertToHtml({ arrayBuffer });
  const lines = htmlToStructuredLines(res.value);
  return parseWordLines(lines, defaultSubject);
}

export function buildBatchPayload(
  parsed: ParsedWordQuestion[],
  slotId: string
): {
  questions: Record<string, QuizQuestionPublic>;
  answerKeys: Record<string, { questionId: string; slotId: string; correctIndex: number }>;
} {
  const questions: Record<string, QuizQuestionPublic> = {};
  const answerKeys: Record<string, { questionId: string; slotId: string; correctIndex: number }> = {};

  parsed.forEach((p, idx) => {
    const qid = `qw_${Date.now().toString(36)}_${idx + 1}`;
    questions[qid] = {
      id: qid,
      slotId,
      subject: p.subject || 'Umum',
      prompt: p.prompt,
      options: p.options.slice(0, 5),
    };
    answerKeys[qid] = {
      questionId: qid,
      slotId,
      correctIndex: Math.max(0, Math.min(p.correctIndex, Math.min(5, p.options.length) - 1)),
    };
  });

  return { questions, answerKeys };
}
