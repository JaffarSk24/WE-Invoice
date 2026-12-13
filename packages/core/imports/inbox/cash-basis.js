// The wording a supplier under the VAT cash scheme must print on his
// invoice (222/2004 § 68d ods. 4: "daň sa uplatňuje na základe prijatia
// platby"; the same words as the particular of § 71 ods. 2 písm. o):
// "uplatňovanie dane (DPH) na základe prijatia platby"). Without the
// words the tax arises by § 19, so the wording itself is the evidence.
import { cleanText, fold } from './text-scan.js';
import { parseXml } from './xml.js';

const WORDING = /(?:^|[^a-z])uplatn(?:uje|ovani[ae])\s+(?:(?:dane|dph|dan)\s+(?:z\s+pridanej\s+hodnoty\s+)?)?na\s+zaklade\s+prijatia\s+platby/;

/** True when a text carries the wording of the cash scheme (any case, with or without diacritics). */
export function mentionsCashBasis(text) {
  return WORDING.test(fold(cleanText(text)));
}

// Texts of the note elements of an e-invoice: UBL and ISDOC "Note", CII "IncludedNote".
function noteTexts(node, out = []) {
  if (node.name === 'Note' || node.name === 'IncludedNote') out.push(node.text, ...node.children.map(c => c.text));
  node.children.forEach(c => noteTexts(c, out));
  return out;
}

/** True when a note of an e-invoice XML carries the wording of the cash scheme. */
export function xmlNotesMentionCashBasis(xml) {
  try {
    return noteTexts(parseXml(xml)).some(mentionsCashBasis);
  } catch (e) {
    if (e && e.code) return false;
    throw e;
  }
}
