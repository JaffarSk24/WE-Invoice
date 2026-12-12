// "Presun": every company of this installation in one .wemove file, to
// move the books to another program or another computer. A password is
// strongly suggested (the file holds every company's books and payroll
// people), never forced; files that could not be taken from Drive are
// named before saving, and the user decides whether to save without them.
import { h, append } from '../../ui/dom.js';
import { t } from '../../i18n/index.js';
import { showToast, showError } from '../../ui/toast.js';
import { openModal } from '../../ui/modal.js';
import { eximSource } from './source.js';
import { exportMoveFile, moveFileName } from './move-file.js';
import { saveFile } from './files.js';
import { MIN_PASSWORD } from './backup-file.js';

function askMissing(count) {
  return new Promise(resolve => {
    let done = false;
    openModal({
      title: t('exim.move.missingTitle'),
      body: h('p', {}, t('exim.move.missingText', { n: count })),
      onClose: () => { if (!done) resolve(false); },
      actions: [
        { label: t('common.cancel'), onClick: (m) => m.close() },
        { label: t('exim.move.continue'), kind: 'primary', onClick: (m) => { done = true; resolve(true); m.close(); } }
      ]
    });
  });
}

export function renderMovePanel(panel, deps = {}) {
  const source0 = eximSource();
  const canMove = Boolean(source0.store && source0.store.workspace && source0.store.companies().length) && !source0.demo;
  const password = h('input', { type: 'password', id: 'exim-move-password', autocomplete: 'new-password', minlength: MIN_PASSWORD });
  const repeat = h('input', { type: 'password', id: 'exim-move-repeat', autocomplete: 'new-password' });
  const status = h('p', { class: 'small muted', id: 'exim-move-status', role: 'status', 'aria-live': 'polite' });
  const button = h('button', { type: 'button', class: 'btn btn-primary', id: 'exim-move-save', disabled: !canMove }, t('exim.move.save'));
  button.addEventListener('click', async () => {
    if (password.value && password.value !== repeat.value) return showToast(t('exim.backup.mismatch'), { type: 'error' });
    if (password.value && password.value.length < MIN_PASSWORD) return showToast(t('errors.BACKUP_PASSWORD_SHORT'), { type: 'error' });
    const progress = (p) => {
      status.textContent = p.step === 'pack' ? t('exim.move.packing') : t('exim.move.progress', { n: p.done + 1, total: p.total, name: p.name || '' });
    };
    try {
      button.disabled = true;
      const { store } = eximSource();
      const result = await exportMoveFile(store, { password: password.value || null, onProgress: progress, ...(deps.move || {}) });
      if (result.missing.length && !(await askMissing(result.missing.length))) {
        status.textContent = '';
        return;
      }
      await saveFile(moveFileName(), result.bytes, 'application/zip', deps.transport);
      status.textContent = '';
      showToast(t('exim.move.saved', { companies: result.companies }), { type: 'success' });
    } catch (e) {
      status.textContent = '';
      showError(e, 'errors.MOVE_FAILED');
    } finally {
      button.disabled = !canMove;
    }
  });

  append(panel, [
    h('section', { class: 'card exim-card', id: 'exim-move' },
      h('h2', {}, t('exim.move.title')),
      h('p', { class: 'muted' }, t('exim.move.text')),
      h('p', { class: 'small' }, t('exim.move.excluded')),
      !canMove ? h('p', { class: 'callout' }, t(source0.demo ? 'exim.demoReadOnly' : 'exim.noCompany')) : null,
      h('div', { class: 'exim-grid' },
        h('div', { class: 'field' }, h('label', { for: 'exim-move-password' }, t('exim.backup.password')), password, h('div', { class: 'field-hint' }, t('exim.move.passwordHint', { n: MIN_PASSWORD }))),
        h('div', { class: 'field' }, h('label', { for: 'exim-move-repeat' }, t('exim.backup.repeat')), repeat)),
      h('div', { class: 'exim-actions' }, button), status)
  ]);
}
