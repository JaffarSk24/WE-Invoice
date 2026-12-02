// German texts: correcting a saved cash voucher, cancelled vouchers in the cash
// book and the documents attached to a voucher (cash desk).
export default {
  "cash.voucher.edit": "Text bearbeiten",
  "cash.voucher.editTitle": "Beleg {number} bearbeiten",
  "cash.voucher.editHint": "Hier ändern sich nur die Texte. Betrag, Datum, Art, Kasse, Nummer und USt bleiben: Um sie zu ändern, stornieren Sie den Beleg und erfassen Sie ihn neu.",
  "cash.voucher.edited": "Beleg {number} ist geändert.",
  "errors.CASH_VOUCHER_NOT_FOUND": "Der Kassenbeleg wurde nicht gefunden.",
  "errors.CASH_VOUCHER_CANCELLED": "Ein stornierter Beleg kann nicht bearbeitet werden.",
  "errors.CASH_VOUCHER_PAYMENT": "Dieser Beleg gehört zur Zahlung eines Dokuments, sein Text folgt der Zahlung.",
  "errors.CASH_VOUCHER_FIELD_LOCKED": "Betrag, Datum, Art, Kasse, Nummer und USt eines gespeicherten Belegs ändern sich nicht. Stornieren Sie den Beleg und erfassen Sie ihn neu.",
  "errors.CASH_VOUCHER_PURPOSE_MISSING": "Geben Sie den Zweck ein.",
  "errors.CASH_VOUCHER_VAT_PARTNER": "Der Beleg enthält USt, daher bleibt die USt-IdNr. (IČ DPH) des Partners. Um sie zu ändern, stornieren Sie den Beleg und erfassen Sie ihn neu.",
  "cash.showCancelled": "Stornierte anzeigen",
  "cash.cancelledBadge": "Storniert",
  "cash.voucher.attach": "Beleg anhängen",
  "cash.voucher.attachHint": "Scan oder Foto des Belegs, höchstens {max} je Datei.",
  "cash.voucher.attachments": "Anhänge",
  "cash.voucher.openAttachment": "{name} öffnen",
  "cash.voucher.savedNoAttachment": "Beleg {number} ist gespeichert, aber ohne Anhang."
};
