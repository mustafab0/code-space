const $ = id => document.getElementById(id);

export class FeaturePanel {
  constructor(sourceFiles) {
    this.sourceFiles = sourceFiles;
    this.view = 'patch'; this.renderId = 0;
    $('feature-diff').onclick = () => this.open();
    $('close-diff').onclick = () => $('diff-dialog').close();
    $('close-intent').onclick = () => $('intent-dialog').close();
    $('diff-file').onchange = () => this.render();
    document.querySelectorAll('[data-diff-view]').forEach(button => button.onclick = () => {this.view = button.dataset.diffView; this.render();});
  }
  install(model) {
    this.comparison = model.comparison;
    $('feature-diff').hidden = !this.comparison;
  }
  intent() {
    const c = this.comparison;
    $('intent-text').textContent = `${c.title}\n\nSource: ${c.intentSource}${c.url ? '\n'+c.url : ''}\n\n${c.intent}\n\nCommits:\n${c.commits.map(item => item.sha.slice(0,8)+' '+item.subject).join('\n')}`;
    $('intent-dialog').showModal();
  }
  open(path) {
    const c = this.comparison;
    $('diff-title').textContent = c.title;
    $('diff-meta').textContent = `${c.branch} ${c.head.slice(0,8)} · ${c.baseBranch} ${c.base.slice(0,8)} · Diff from common ancestor ${c.mergeBase.slice(0,8)}`;
    $('diff-file').replaceChildren(...c.files.map(file => new Option(`${file.status} · ${file.path}`, file.path)));
    if (path) $('diff-file').value = path;
    this.view = 'patch'; this.render(); $('diff-dialog').showModal();
  }
  async render() {
    const id = ++this.renderId;
    const file = this.comparison.files.find(file => file.path === $('diff-file').value);
    const view = this.view;
    document.querySelectorAll('[data-diff-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.diffView === view)));
    $('diff-code').textContent = 'Loading source…';
    try {
      let text = file.patch;
      if (view !== 'patch') {
        const key = view === 'before' ? file.beforeSource : file.afterSource;
        text = key ? (await this.sourceFiles())[key].text : 'No text on this side: the file is absent or binary.';
      }
      if (id !== this.renderId) return;
      $('diff-code').replaceChildren(...text.split('\n').map((text, index) => {
        const line = document.createElement('span'); line.className = 'diff-line';
        if (view === 'patch') line.classList.add(text.startsWith('+')?'added':text.startsWith('-')?'removed':text.startsWith('@@')?'hunk':'context');
        line.textContent = (view === 'patch' ? '' : `${index+1}  `) + (text || ' '); return line;
      }));
    } catch (error) {if (id === this.renderId) $('diff-code').textContent = error.message;}
  }
}
