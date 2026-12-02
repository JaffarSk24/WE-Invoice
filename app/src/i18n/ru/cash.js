// Russian texts: correcting a saved cash voucher, cancelled vouchers in the cash
// book and the documents attached to a voucher (cash desk).
export default {
  "cash.voucher.edit": "Изменить текст",
  "cash.voucher.editTitle": "Изменение ордера {number}",
  "cash.voucher.editHint": "Здесь меняются только тексты. Сумма, дата, вид, касса, номер и НДС остаются: чтобы их изменить, сторнируйте ордер и введите его заново.",
  "cash.voucher.edited": "Ордер {number} изменён.",
  "errors.CASH_VOUCHER_NOT_FOUND": "Кассовый ордер не найден.",
  "errors.CASH_VOUCHER_CANCELLED": "Сторнированный ордер нельзя изменить.",
  "errors.CASH_VOUCHER_PAYMENT": "Этот ордер относится к оплате документа, его текст следует за оплатой.",
  "errors.CASH_VOUCHER_FIELD_LOCKED": "Сумма, дата, вид, касса, номер и НДС сохранённого ордера не меняются. Сторнируйте ордер и введите его заново.",
  "errors.CASH_VOUCHER_PURPOSE_MISSING": "Укажите назначение.",
  "errors.CASH_VOUCHER_VAT_PARTNER": "Ордер с НДС, поэтому IČ DPH партнёра остаётся. Чтобы его изменить, сторнируйте ордер и введите его заново.",
  "cash.showCancelled": "Показать сторнированные",
  "cash.cancelledBadge": "Сторнирован",
  "cash.voucher.attach": "Приложить документ",
  "cash.voucher.attachHint": "Скан или фото документа, не больше {max} на файл.",
  "cash.voucher.attachments": "Вложения",
  "cash.voucher.openAttachment": "Открыть {name}",
  "cash.voucher.savedNoAttachment": "Ордер {number} сохранён, но без вложения."
};
