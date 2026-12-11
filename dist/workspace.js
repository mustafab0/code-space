const $ = id => document.getElementById(id);
async function request(path, data, headers = {}) {
  const response = await fetch(path, data ? {method:'POST', headers:{'Content-Type':'application/json', ...headers}, body:JSON.stringify(data)} : {cache:'no-store'});
  if (response.status === 404 || response.status === 501) throw new Error('Restart the explorer with start.py to open workspaces.');
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Could not open workspace.');
  return body;
}

export class WorkspacePanel {
  constructor(load) {
    this.load = load;
    this.current = '';
    $('open-workspace').onclick = () => {$('workspace-dialog').showModal(); this.refresh().catch(error => this.status(error.message));};
    $('close-workspace').onclick = () => $('workspace-dialog').close();
    $('workspace-picker').onchange = async event => {
      try {await this.activate(event.target.value);}
      catch (error) {event.target.value = this.current; this.status(error.message); $('workspace-dialog').showModal();}
    };
    $('open-agent-prompt').onclick = () => this.openPrompt();
    $('close-agent-prompt').onclick = () => $('agent-prompt-dialog').close();
    $('copy-agent-prompt').onclick = async () => {
      try {await navigator.clipboard.writeText($('prompt-text').value); $('prompt-status').textContent = 'Copied. Paste it into your agent chat.';}
      catch {$('prompt-text').focus(); $('prompt-text').select(); $('prompt-status').textContent = 'Clipboard unavailable. Copy the selected prompt below.';}
    };
    $('workspace-form').onsubmit = event => {event.preventDefault(); this.create();};
  }

  async openPrompt() {
    $('agent-prompt-dialog').showModal();
    $('copy-agent-prompt').disabled = true;
    $('prompt-text').value = '';
    $('prompt-source').oninput = $('prompt-intention').oninput = null;
    $('prompt-status').textContent = 'Loading prompt…';
    try {
      const response = await fetch('/prompt.md', {cache:'no-store'});
      if (!response.ok) throw new Error(`Could not load prompt.md (HTTP ${response.status}).`);
      const template = await response.text();
      const current = this.current && this.current !== 'imported' ? `${$('workspace-picker').selectedOptions[0].textContent} (ID: ${this.current}; context only)` : 'None selected';
      const update = () => {
        const fields = {SERVER:location.origin, SOURCE:$('prompt-source').value.trim() || '[Paste the PR, branch or folder here]', INTENTION:$('prompt-intention').value.trim() || '[Describe your question and intended outcome]', WORKSPACE:current};
        $('prompt-text').value = template.replace(/\{\{(SERVER|SOURCE|INTENTION|WORKSPACE)\}\}/g, (_, name) => fields[name]);
        $('prompt-status').textContent = '';
      };
      $('prompt-source').oninput = $('prompt-intention').oninput = update;
      update(); $('copy-agent-prompt').disabled = false;
    } catch (error) {$('prompt-status').textContent = error.message;}
  }

  status(text) {$('workspace-status').textContent = text;}
  busy(value) {
    $('build-workspace').disabled = value;
    $('workspace-location').disabled = value;
    $('workspace-branch').disabled = value; $('workspace-base').disabled = value;
    $('workspace-picker').disabled = value;
    $('build-workspace').textContent = value ? 'Building…' : 'Build and open';
  }

  async refresh() {
    const items = await request('/api/workspaces');
    const picker = $('workspace-picker');
    picker.replaceChildren(new Option('Choose a workspace', ''));
    for (const item of items) {
      const option = new Option(item.name + (item.status === 'ready' ? '' : ` · ${item.status}`), item.id);
      option.disabled = item.status !== 'ready'; option.title = item.location; picker.append(option);
    }
    if (this.current === 'imported') {const option = new Option('Imported map', 'imported'); option.disabled = true; picker.append(option);}
    picker.value = this.current;
  }

  async activate(id, context = null) {
    $('workspace-picker').disabled = true;
    try {
      await this.load(id, context);
      this.current = id;
      localStorage.setItem('atoms-workspace', id);
      $('workspace-picker').value = id;
    } finally {$('workspace-picker').disabled = false;}
  }

  async start() {
    try {
      // Read the shared focus before loading a map can save a new selection.
      const context = (await request('/api/review')).selection?.context;
      await this.refresh();
      const id = context?.workspaceId || '';
      if (context && [...$('workspace-picker').options].some(option => option.value === id && !option.disabled)) {
        await this.activate(id, context);
      } else {
        await this.activate(localStorage.getItem('atoms-workspace') || '');
      }
    } catch (error) {await this.load(''); this.status(error.message); $('workspace-dialog').showModal();}
  }

  async uploadMap(data, filename) {
    return request('/api/maps', data, {'X-Map-Filename':encodeURIComponent(filename)});
  }

  async create() {
    this.busy(true); this.status('Preparing workspace…');
    try {
      let item = await request('/api/workspaces', {location:$('workspace-location').value, branch:$('workspace-branch').value, base:$('workspace-base').value});
      while (!['ready', 'error'].includes(item.status)) {
        this.status(({queued:'Waiting to build…', comparing:'Reading commits, comparing changes, and mapping call sites…', cloning:'Cloning repository…', building:'Reading source and building the map…'})[item.status]);
        await new Promise(resolve => setTimeout(resolve, 1000));
        item = await request('/api/workspaces/' + item.id);
      }
      if (item.status === 'error') throw new Error(item.error);
      await this.refresh(); await this.activate(item.id);
      this.status(`Opened ${item.name}: ${item.coverage.files} source files.`);
      $('workspace-dialog').close();
    } catch (error) {this.status(error.message); if (!$('workspace-dialog').open) $('workspace-dialog').showModal();}
    finally {this.busy(false);}
  }
}
