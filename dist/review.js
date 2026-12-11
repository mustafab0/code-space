const $ = id => document.getElementById(id);

async function request(path, payload) {
  const response = await fetch(path, payload ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)} : {cache:'no-store'});
  if (!response.ok) {
    if (response.status === 404 || response.status === 501) throw new Error('Restart the explorer with start.py to enable comments.');
    const error = await response.json();
    throw new Error(error.error || 'Could not save this review.');
  }
  return response.json();
}

export class ReviewPanel {
  constructor() {
    this.context = null;
    this.comments = [];
    this.drafts = new Map();
    this.queue = Promise.resolve();
    for (const name of ['inspect', 'discuss']) $(name+'-tab').onclick = () => {
      $('detail').hidden = name !== 'inspect';
      $('discussion').hidden = name !== 'discuss';
      for (const tab of ['inspect', 'discuss']) $(tab+'-tab').setAttribute('aria-selected', String(tab === name));
      if (name === 'discuss') this.refresh();
    };
    $('comment-body').oninput = () => this.drafts.set(this.context.key, $('comment-body').value);
    $('comment-form').onsubmit = event => {event.preventDefault(); this.submit();};
    $('copy-context').onclick = () => this.copy();
    $('refresh-comments').onclick = () => this.refresh();
    setInterval(() => {if (!document.hidden && !$('discussion').hidden) this.refresh();}, 4000);
  }

  select(context, sourceReady) {
    this.context = context;
    $('review-object').textContent = context.object?.name || context.scene.title;
    $('review-description').textContent = context.object?.summary || context.scene.description;
    $('review-location').textContent = context.port ? `${context.port.direction === 'out' ? 'Output' : 'Input'}: ${context.port.name}` : context.source ? `${context.source.path}:${context.source.line}` : context.scene.title;
    $('comment-body').value = this.drafts.get(context.key) || '';
    $('context-fallback').hidden = true;
    this.render();
    this.status('Saving selected context…');
    const ready = sourceReady.then(file => {
      if (file && context.source) {
        const start = Math.max(0, context.source.line - 11);
        context.source = {...context.source, sha256:file.sha256, excerptStart:start+1, excerpt:file.text.split('\n').slice(start, start+46).join('\n')};
      }
      return context;
    });
    this.ready = ready;
    this.queue = this.queue.catch(() => {}).then(async () => request('/api/selection', {context:await ready}));
    this.queue.then(() => {if (this.context === context) this.status('Selected context saved for review.');})
      .catch(error => {if (this.context === context) this.status(error.message);});
    if (!$('discussion').hidden) this.refresh();
  }

  status(message) { $('review-status').textContent = message; }

  async refresh() {
    try { this.comments = (await request('/api/review')).comments; this.render(); }
    catch (error) { this.status(error.message); }
  }

  render() {
    const list = $('comments');
    list.replaceChildren();
    const comments = this.comments.filter(item => item.context.key === this.context?.key);
    if (!comments.length) {
      const empty = document.createElement('p'); empty.className = 'muted'; empty.textContent = 'No comments on this piece yet.'; list.append(empty);
    }
    for (const item of comments) {
      const thread = document.createElement('article'); thread.className = 'comment-thread';
      for (const entry of [item, ...item.replies]) {
        const row = document.createElement('div'); row.className = entry === item ? 'comment' : 'reply';
        const author = document.createElement('small'); author.textContent = `${entry === item ? 'You' : 'Assistant'} · ${new Date(entry.created).toLocaleString()}`;
        const body = document.createElement('p'); body.textContent = entry.body;
        row.append(author, body); thread.append(row);
      }
      if (!item.replies.length) {const note = document.createElement('small'); note.textContent = 'Saved locally · Ask your assistant to review'; thread.append(note);}
      list.append(thread);
    }
  }

  async submit() {
    const context = this.context, ready = this.ready, body = $('comment-body').value;
    if (!body.trim()) return;
    $('save-comment').disabled = true;
    try {
      await request('/api/comments', {context:await ready, body});
      if (this.drafts.get(context.key) === body) {
        this.drafts.delete(context.key);
        if (this.context === context) $('comment-body').value = '';
      }
      await this.refresh();
      this.status('Comment saved. Ask your assistant to review it in chat.');
    } catch (error) {this.status(error.message);}
    finally {$('save-comment').disabled = false;}
  }

  async copy() {
    try {
      const context = await this.ready;
      const text = 'Review this selected code and its comments. The map describes source, not live execution.\n\n' + JSON.stringify({context, comments:this.comments.filter(item => item.context.key === context.key)}, null, 2);
      try {await navigator.clipboard.writeText(text); this.status('Context copied. Paste it into your LLM chat.');}
      catch {const field = $('context-fallback'); field.hidden = false; field.value = text; field.focus(); field.select(); this.status('Copy the selected context text below.');}
    } catch (error) {this.status(error.message);}
  }
}
