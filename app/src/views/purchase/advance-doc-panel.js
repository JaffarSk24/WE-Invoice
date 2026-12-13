// The advance tax documents a received final invoice settles. The final invoice deducts only the rest of the tax once it is linked to them
// (222/2004 § 49 ods. 1, § 51 ods. 1 písm. a)); without the link it deducts its whole tax again. The panel shows the linked documents with a
// button to remove the link and, while the supplier has an open advance tax document, a button to link one.
import { advanceDocsFor, deductedAdvanceDocsOf, withAdvanceDeduction, withoutAdvanceDeduction } from '@we-invoice/core';
import { h, icon } from '../../ui/dom.js';
import { t } from '../../i18n/index.js';
import { showToast, showError } from '../../ui/toast.js';
import { openModal } from '../../ui/modal.js';
import { navigate } from '../../router.js';
import { selectField } from '../../components/fields.js';
import { formatAmount } from '../../components/decimal.js';
import { formatDate } from '../../components/dates.js';

const label = (d) => [d.number || t('purchase.advance.noNumber'), d.issueDate ? formatDate(d.issueDate) : null, d.totals?.gross ? formatAmount(d.totals.gross, d.currency || 'EUR') : null].filter(Boolean).join(' · ');

async function saveLinks(store, doc, next) {
  return store.update('documents', doc.id, { links: next.links });
}

function openDialog(doc, choices, { store, route }) {
  const pick = selectField({ label: t('purchase.advanceDoc.choose'), value: choices[0].id, attrs: { id: 'advance-doc-choice' }, options: choices.map(c => ({ value: c.id, label: label(c) })) });
  openModal({
    title: t('purchase.advanceDoc.linkTitle'),
    body: h('div', {}, h('p', { class: 'payment-lead' }, t('purchase.advanceDoc.linkLead')), pick.el),
    actions: [
      { label: t('common.cancel'), onClick: (m) => m.close() },
      {
        label: t('purchase.advance.link'), kind: 'primary',
        onClick: async (m) => {
          const advance = choices.find(c => c.id === pick.value());
          try {
            await saveLinks(store, doc, withAdvanceDeduction(store.get('documents', doc.id), advance));
            m.close();
            showToast(t('purchase.advanceDoc.linked', { advance: advance.number || '', invoice: doc.number || '' }), { type: 'success' });
            navigate(`${route}/${doc.id}`);
          } catch (e) {
            showError(e, 'errors.PURCHASE_SAVE_FAILED');
          }
        }
      }
    ]
  });
}

/** The advance tax document block of a received final invoice's review, or null. */
export function advanceDocPanel(doc, { store, writable, route }) {
  const documents = store.list('documents').filter(d => !d.deleted);
  const linked = deductedAdvanceDocsOf(doc, documents);
  const choices = writable ? advanceDocsFor(doc, documents) : [];
  if (!linked.length && !choices.length) return null;
  const rows = linked.map(({ advance, docId }) => h('div', { class: 'advance-row' },
    advance ? h('a', { href: `#/${route}/${advance.id}`, class: 'advance-doc' }, label(advance)) : h('span', {}, t('purchase.advance.missing')),
    writable ? h('button', {
      type: 'button', class: 'btn btn-ghost btn-sm', dataset: { action: 'unlink-advance-doc' },
      onclick: async () => {
        try {
          await saveLinks(store, doc, withoutAdvanceDeduction(store.get('documents', doc.id), docId));
          showToast(t('purchase.advanceDoc.unlinked'), { type: 'success' });
          navigate(`${route}/${doc.id}`);
        } catch (e) {
          showError(e, 'errors.PURCHASE_SAVE_FAILED');
        }
      }
    }, t('purchase.advance.unlink')) : null));
  return h('div', { class: 'advance-info card', dataset: { advance: 'tax-docs' } },
    h('p', { class: 'advance-title' }, icon('file-check'), t(linked.length ? 'purchase.advanceDoc.deducts' : 'purchase.advanceDoc.offer')),
    rows,
    choices.length ? h('button', { type: 'button', class: 'btn btn-sm', dataset: { action: 'link-advance-doc' }, onclick: () => openDialog(doc, choices, { store, route }) },
      icon('file-check'), t('purchase.advanceDoc.linkButton')) : null);
}
