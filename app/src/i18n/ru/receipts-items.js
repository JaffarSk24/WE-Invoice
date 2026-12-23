// Russian texts of the items of a receipt: what is surely the company's is counted, the doubtful is off until ticked.
export default {
  'receipts.items.title': 'Позиции чека',
  'receipts.items.hint': 'Отмеченное учитывается. Сомнительные позиции выключены: включите те, что относятся к фирме.',
  'receipts.items.counted': 'Учитывается: {amount}',
  'receipts.items.leftOut': 'Не учитывается: {amount}',
  'receipts.items.paid': 'Оплачено всего: {amount}',
  'receipts.items.all': 'Учесть всё',
  'receipts.items.sure': 'Только точные',
  'receipts.items.money': 'В расходы и в оплату идёт только учтённая часть.',
  'receipts.items.leftTitle': 'Неучтённые позиции',
  'receipts.items.leftSum': 'Всего не учтено: {amount}',
  'receipts.reason.FOOD': 'Еда: всегда требует подтверждения',
  'receipts.reason.DRINK': 'Напиток: всегда требует подтверждения',
  'receipts.reason.ALCOHOL': 'Алкоголь: всегда требует подтверждения',
  'receipts.reason.TOBACCO': 'Табачное изделие',
  'receipts.reason.DEPOSIT': 'Залог за тару',
  'receipts.reason.PERSONAL': 'Похоже на личную покупку',
  'receipts.reason.LEFT_BEFORE': 'В прошлый раз это не учли',
  'receipts.reason.UNKNOWN': 'Программа этого ещё не знает',
  'errors.RECEIPT_ITEMS_ALL_OFF': 'Все позиции выключены. Включите то, что относится к фирме, или удалите чек, если не относится ничего.',
  'errors.RECEIPT_ITEMS_BELOW_ZERO': 'Скидка больше отмеченных позиций. Отметьте и другие позиции, на которые она дана, или учтите всё.'
};
