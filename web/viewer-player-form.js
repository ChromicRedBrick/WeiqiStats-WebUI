/* Local viewer only. Shared fields and duplicate handling for player records. */
(function () {
  'use strict';

  function aliases(value) {
    if (Array.isArray(value)) return value;
    if (typeof value === 'string' && value.trimStart().startsWith('[')) {
      try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed)) return parsed;
      } catch (_) {}
    }
    return String(value || '').split(/[\n,，、;；]+/).map(name => name.trim()).filter(Boolean);
  }

  function render(container, schema, record = {}, {idPrefix = ''} = {}) {
    const doc = container.ownerDocument;
    container.replaceChildren(...schema.map(spec => {
      const value = spec.type === 'aliases' ? aliases(record[spec.key]).join('\n') : record[spec.key] ?? '';
      let choices;
      if (spec.key === 'nationality') choices = [...Object.entries(window.GoViewerFlags.countries), ['EUR', '欧洲'], ['UNK', '未知']];
      if (spec.type === 'precision') choices = [['day', '日'], ['month', '月'], ['year', '年'], ['unknown', '未知']];
      if (spec.type === 'verification') choices = ['已核实', '部分核实', '待核', '不适用', '未记录'].map(status => [status, status]);
      const multiline = spec.type === 'aliases' || /notes?$/.test(spec.key);
      const control = doc.createElement(choices ? 'select' : multiline ? 'textarea' : 'input');
      if (choices) {
        if (value && !choices.some(([key]) => key === value)) choices.push([value, '原值']);
        for (const [key, label] of [['', '—'], ...choices]) {
          const option = doc.createElement('option');
          option.value = key;
          option.textContent = label;
          control.append(option);
        }
      } else if (multiline) {
        control.rows = 3;
        if (spec.type === 'aliases') control.placeholder = '每行一个别名，也可用逗号分隔';
      } else {
        control.type = spec.type === 'integer' && idPrefix ? 'number' : 'text';
        if (spec.type === 'birthdate') control.placeholder = 'YYYY、YYYY-MM 或 YYYY-MM-DD';
      }
      control.value = value;
      control.name = spec.key;
      if (idPrefix) control.id = idPrefix + spec.key;
      control.required = Boolean(spec.required);
      control.disabled = Boolean(spec.protected);
      if (spec.protected_reason) control.title = spec.protected_reason;
      control.dataset.initialValue = control.value.trim();
      control.dataset.fieldType = spec.type || '';
      const field = doc.createElement('label');
      field.className = 'editor-field';
      if (multiline && idPrefix) field.classList.add('editor-field-wide');
      const caption = doc.createElement('span');
      caption.textContent = spec.label;
      field.append(caption, control);
      return field;
    }));
  }

  function changes(container, {omitEmpty = false, numericIntegers = false} = {}) {
    const fields = {};
    for (const field of container.querySelectorAll('[name]:not(:disabled)')) {
      const value = field.value.trim();
      if (value === field.dataset.initialValue || (omitEmpty && !value)) continue;
      const type = field.dataset.fieldType;
      if (type === 'aliases') {
        const names = aliases(value);
        if (names.length || !omitEmpty) fields[field.name] = names.length ? names : null;
      } else {
        fields[field.name] = numericIntegers && type === 'integer' && value ? Number(value) : value || null;
      }
    }
    return fields;
  }

  function create(api, token, fields, confirmed) {
    return api('/api/players', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Editor-Token': token},
      body: JSON.stringify({fields, confirm_duplicate: confirmed}),
    });
  }

  function showDuplicates(container, error) {
    if (error.status !== 409 || !Array.isArray(error.data?.similar)) return false;
    const doc = container.ownerDocument;
    const message = doc.createElement('p');
    message.className = 'editor-error';
    message.textContent = '发现可能重名或重复的档案。';
    const list = doc.createElement('ul');
    list.className = 'similar-list';
    for (const player of error.data.similar) {
      const item = doc.createElement('li');
      const name = doc.createElement('strong');
      name.textContent = player.name_zh;
      item.append(name, [player.name_native, player.id, player.reason].filter(Boolean).map(text => ' · ' + text).join(''));
      list.append(item);
    }
    container.replaceChildren(message, list);
    return true;
  }

  window.GoViewerPlayerForm = {render, changes, create, showDuplicates};
})();
