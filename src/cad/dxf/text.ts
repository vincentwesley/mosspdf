// Text cleanup for DXF TEXT and MTEXT: control codes out, special characters in, plain lines left.

/** %%c, %%d, %%p and %%nnn codes used by TEXT (and sometimes MTEXT). Underline / overline toggles are dropped. */
export function plainText(s: string): string {
  return s
    .replace(/%%(\d{3})/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/%%[cC]/g, "Ø")
    .replace(/%%[dD]/g, "°")
    .replace(/%%[pP]/g, "±")
    .replace(/%%[uUoOkK]/g, "")
    .replace(/%%%/g, "%")
    .replace(/\\U\+([0-9a-fA-F]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

/**
 * MTEXT formatting codes stripped to plain text with "\n" line breaks.
 * Keeps the words; drops fonts, heights, colours, tracking, alignment and underline. Stacked fractions (\S1/2;) become "1/2".
 */
export function mtextPlain(raw: string): string {
  let out = "";
  let i = 0;
  const n = raw.length;
  while (i < n) {
    const ch = raw[i];
    if (ch === "{" || ch === "}") { i++; continue; }
    if (ch !== "\\") { out += ch; i++; continue; }
    const code = raw[i + 1];
    if (code === undefined) { i++; continue; }
    switch (code) {
      case "P": case "X": out += "\n"; i += 2; break;
      case "~": out += " "; i += 2; break;
      case "\\": case "{": case "}": out += code; i += 2; break;
      case "L": case "l": case "O": case "o": case "K": case "k": i += 2; break;
      case "S": {
        const end = raw.indexOf(";", i + 2);
        const body = end < 0 ? raw.slice(i + 2) : raw.slice(i + 2, end);
        out += body.replace(/[#^]/, "/").replace(/\^/g, "");
        i = end < 0 ? n : end + 1;
        break;
      }
      case "U": {
        const m = /^\\U\+([0-9a-fA-F]{4})/.exec(raw.slice(i, i + 7));
        if (m) { out += String.fromCharCode(parseInt(m[1], 16)); i += 7; }
        else { i += 2; }
        break;
      }
      case "M": {
        // \M+nXXXX: a double-byte character in an old code page. Can't decode without the page: drop it.
        const m = /^\\M\+\d[0-9a-fA-F]{4}/.exec(raw.slice(i, i + 9));
        i += m ? 9 : 2;
        break;
      }
      case "f": case "F": case "H": case "h": case "C": case "c": case "T": case "t": case "Q": case "q":
      case "W": case "w": case "A": case "a": case "p": {
        // Codes with an argument that ends at ";".
        const end = raw.indexOf(";", i + 2);
        i = end < 0 ? n : end + 1;
        break;
      }
      default:
        out += code;
        i += 2;
    }
  }
  return plainText(out).replace(/\r\n?/g, "\n");
}
