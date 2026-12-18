/** Create an element: h('a', { href: '#', onclick: fn }, 'text', child, ...). */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  let value;
  for (const [key, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (key === 'value') value = v;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), v);
    else if (key === 'class') el.className = v;
    else if (key in el && key !== 'list') el[key] = v; // an input's `list` can only be set as an attribute
    else el.setAttribute(key, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter(c => c != null && c !== false));
  // After the children, so that a <select> already has its options.
  if (value !== undefined) el.value = value;
  return el;
}

/** A <select> over [value, label] pairs. */
export function select(options, value, onchange, attrs) {
  return h('select', { ...attrs, value, onchange: e => onchange(e.target.value) },
    options.map(([v, label]) => h('option', { value: v }, label)));
}
