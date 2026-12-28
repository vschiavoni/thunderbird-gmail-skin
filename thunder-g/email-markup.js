// Gmail's email vocabulary is a subset of Schema.org. Read it as inert data.
const GM_MARKUP_LIMIT = 512 * 1024;
const GM_MARKUP_CARDS = {
  Order: ['Order', ['Order number', 'orderNumber'], ['Merchant', 'merchant.name', 'seller.name'],
    ['Status', 'orderStatus']],
  ParcelDelivery: ['Delivery', ['Tracking number', 'trackingNumber'], ['Carrier', 'carrier.name'],
    ['Expected delivery', 'expectedArrivalUntil', 'expectedArrivalFrom']],
  Invoice: ['Invoice', ['Amount due', 'totalPaymentDue'], ['Provider', 'provider.name'],
    ['Due date', 'paymentDueDate', 'paymentDue'], ['Status', 'paymentStatus']],
  BusReservation: ['Bus reservation', ['Route', 'reservationFor.name', 'reservationFor.busName'],
    ['Departure', 'reservationFor.departureTime'], ['From', 'reservationFor.departureBusStop.name'],
    ['To', 'reservationFor.arrivalBusStop.name']],
  EventReservation: ['Event reservation', ['Event', 'reservationFor.name'],
    ['Starts', 'reservationFor.startDate'], ['Venue', 'reservationFor.location.name']],
  FlightReservation: ['Flight reservation', ['Flight', 'reservationFor.flightNumber'],
    ['Airline', 'reservationFor.airline.name'], ['Departure', 'reservationFor.departureTime'],
    ['From', 'reservationFor.departureAirport.iataCode', 'reservationFor.departureAirport.name'],
    ['To', 'reservationFor.arrivalAirport.iataCode', 'reservationFor.arrivalAirport.name']],
  HotelReservation: ['Hotel reservation', ['Hotel', 'reservationFor.name'],
    ['Check-in', 'checkinTime'], ['Check-out', 'checkoutTime']],
  RentalCarReservation: ['Car rental', ['Car', 'reservationFor.name'],
    ['Pickup', 'pickupLocation.name'], ['Pickup time', 'pickupTime'], ['Return time', 'dropoffTime']],
  RestaurantReservation: ['Restaurant reservation', ['Restaurant', 'reservationFor.name'],
    ['Time', 'startTime'], ['Party size', 'partySize']],
  TrainReservation: ['Train reservation', ['Train', 'reservationFor.trainNumber', 'reservationFor.trainName'],
    ['Departure', 'reservationFor.departureTime'], ['From', 'reservationFor.departureStation.name'],
    ['To', 'reservationFor.arrivalStation.name']],
};

function gmMarkupList(value) {
  return Array.isArray(value) ? value.slice(0, 32) : value == null ? [] : [value];
}

function gmMarkupType(value, allowBare = true) {
  if (typeof value !== 'string') return '';
  const match = /^https?:\/\/schema\.org\/([A-Za-z]+)$/.exec(value);
  return match?.[1] || (allowBare && /^[A-Za-z]+$/.test(value) ? value : '');
}

function gmMarkupText(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .trim().slice(0, 160);
}

function gmMarkupValue(item, path) {
  let value = item;
  for (const key of path.split('.')) value = gmMarkupList(value)[0]?.[key];
  return gmMarkupList(value)[0];
}

function gmMarkupActionURL(value) {
  if (typeof value !== 'string' || value.length > 4096 || /[{}\s\u0000-\u001f\u007f\\]/.test(value) ||
      !/^https:\/\//i.test(value)) return null;
  try {
    if (typeof Services !== 'undefined') {
      const uri = Services.io.newURI(value);
      return uri.asciiHost && !uri.userPass ? { url: uri.asciiSpec, destination: uri.asciiHostPort } : null;
    }
    const url = new URL(value);
    return !url.username && !url.password ? { url: url.href, destination: url.host } : null;
  } catch (_) {
    return null;
  }
}

function gmMarkupJsonEntities(value) {
  const result = [];
  function visit(value, inheritedSchema, depth) {
    if (depth > 6 || result.length >= 32) return;
    for (const item of gmMarkupList(value)) {
      if (!item || typeof item !== 'object' || result.length >= 32) continue;
      const context = item['@context'];
      const schema = context === undefined ? inheritedSchema :
        gmMarkupList(context).some(entry => typeof entry === 'string' && /^https?:\/\/schema\.org\/?$/.test(entry));
      if (schema) result.push(item);
      visit(item['@graph'], schema, depth + 1);
    }
  }
  visit(value, false, 0);
  return result;
}

function gmMarkupMicrodata(scope, depth = 0) {
  const type = gmMarkupType(scope.getAttribute('itemtype')?.trim().split(/\s+/)[0], false);
  if (!type || depth > 6) return null;
  const item = Object.create(null);
  item['@type'] = type;
  for (const child of Array.from(scope.querySelectorAll('[itemprop]')).slice(0, 160)) {
    if (child.parentElement?.closest('[itemscope]') !== scope) continue;
    const value = child.hasAttribute('itemscope') ? gmMarkupMicrodata(child, depth + 1) :
      child.getAttribute('content') ?? child.getAttribute('href') ?? child.getAttribute('datetime') ??
      child.getAttribute('value') ?? child.textContent;
    for (const prop of child.getAttribute('itemprop').trim().split(/\s+/).slice(0, 8)) {
      if (!/^[A-Za-z][A-Za-z0-9]*$/.test(prop) || value == null) continue;
      if (prop in item) item[prop] = [...gmMarkupList(item[prop]), value];
      else item[prop] = value;
    }
  }
  return item;
}

function gmMarkupCard(entity) {
  const type = gmMarkupList(entity['@type']).map(value => gmMarkupType(value))
    .find(value => Object.hasOwn(GM_MARKUP_CARDS, value) || value === 'EmailMessage');
  if (!type) return null;
  const config = GM_MARKUP_CARDS[type];
  const definition = config ? [...config] : ['Message actions'];
  const title = gmText(definition.shift());
  if (type.endsWith('Reservation')) definition.push(['Reservation number', 'reservationNumber', 'reservationId']);
  const fields = [];
  for (const [label, ...paths] of definition) {
    for (const path of paths) {
      const field = gmMarkupValue(entity, path);
      const text = field && typeof field === 'object' ?
        [gmMarkupText(field.price), gmMarkupText(field.priceCurrency)].filter(Boolean).join(' ') :
        gmMarkupText(field);
      if (text) {
        // Normalize schema status identifiers once for both summary and details.
        fields.push([gmText(label), label === 'Status' ? gmMarkupStatus(text) : text]);
        break;
      }
    }
  }

  const actions = new Map();
  function addAction(label, value) {
    const target = gmMarkupActionURL(value);
    if (target && !actions.has(target.url) && actions.size < 6) actions.set(target.url, { label, ...target });
  }
  for (const action of gmMarkupList(entity.potentialAction)) {
    if (!action || typeof action !== 'object' || action.handler) continue;
    const actionType = gmMarkupType(action['@type']);
    if (!['ViewAction', 'TrackAction', 'CheckInAction'].includes(actionType)) continue;
    const label = gmMarkupText(action.name) ||
      gmText({ ViewAction: type === 'Order' ? 'View order' : 'View details', TrackAction: 'Track package', CheckInAction: 'Check in' }[actionType]);
    for (const target of gmMarkupList(action.target)) {
      if (typeof target === 'string') addAction(label, target);
      else {
        const method = gmMarkupValue(target, 'httpMethod');
        if (!method || String(method).toUpperCase() === 'GET') addAction(label, gmMarkupValue(target, 'urlTemplate'));
      }
    }
    if (action.target == null) addAction(label, gmMarkupValue(action, 'url'));
  }
  if (type === 'Order') {
    const price = gmMarkupText(entity.price);
    if (price) fields.push([gmText('Total'), [price, gmMarkupText(entity.priceCurrency)].filter(Boolean).join(' ')]);
    addAction(gmText('View order'), gmMarkupValue(entity, 'url'));
  }
  if (type === 'ParcelDelivery') addAction(gmText('Track package'), gmMarkupValue(entity, 'trackingUrl'));
  return fields.length || actions.size ? { type, title, fields, actions: [...actions.values()] } : null;
}

function gmExtractMarkupScripts(html, marker) {
  const blocks = [];
  // Gecko strips script nodes when inserting HTML from a privileged document.
  // Capture their text before parsing, then use inert markers to locate them.
  const rawElements = /<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title|xmp|iframe|noscript)\b((?:"[^"]*"|'[^']*'|[^"'<>])*)>([\s\S]*?)(?:<\/\1\s*>|$)/gi;
  const attributes = /([^\s=/'"<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/g;
  const inertHtml = html.replace(rawElements, (whole, tag, attrs, body) => {
    if (tag?.toLowerCase() !== 'script') return whole;
    const type = [...attrs.matchAll(attributes)].find(match => match[1].toLowerCase() === 'type');
    const value = type && (type[2] ?? type[3] ?? type[4]);
    if (value?.trim().toLowerCase() !== 'application/ld+json' || blocks.length >= 16) return '';
    const index = blocks.push(body) - 1;
    return `<span data-gm-markup="${marker}-${index}"></span>`;
  });
  return { inertHtml, blocks };
}

function gmParseEmailMarkup(doc, html) {
  if (!html || html.length > GM_MARKUP_LIMIT || !/ld\+json|itemscope/i.test(html)) return [];
  // Template contents remain inert and are never adopted into the message UI.
  // Thunderbird's reader is an XML document, so parse in a detached HTML document.
  const inertDocument = doc.implementation.createHTMLDocument('');
  const template = inertDocument.createElement('template');
  const marker = Services.uuid.generateUUID().toString().slice(1, -1);
  const { inertHtml, blocks } = gmExtractMarkupScripts(html, marker);
  template.innerHTML = inertHtml;
  const quoted = 'blockquote, .gmail_quote, .moz-forward-container';
  const entities = [];
  for (const node of template.content.querySelectorAll(`[data-gm-markup^="${marker}-"]`)) {
    if (node.closest(quoted)) continue;
    const index = Number(node.getAttribute('data-gm-markup').slice(marker.length + 1));
    try { entities.push(...gmMarkupJsonEntities(JSON.parse(blocks[index]))); } catch (_) {}
  }
  for (const scope of Array.from(template.content.querySelectorAll('[itemscope][itemtype]')).slice(0, 96)) {
    if (scope.parentElement?.closest('[itemscope]') || scope.closest(quoted)) continue;
    const entity = gmMarkupMicrodata(scope);
    if (entity) entities.push(entity);
  }
  const cards = new Map();
  for (const entity of entities) {
    for (const item of [entity, ...gmMarkupList(entity.orderDelivery), ...gmMarkupList(entity.partOfOrder)]) {
      if (!item || typeof item !== 'object') continue;
      const card = gmMarkupCard(item);
      if (card) cards.set(JSON.stringify(card), card);
      if (cards.size >= 6) return [...cards.values()];
    }
  }
  return [...cards.values()];
}

function gmMarkupHtmlPart(message, depth = 0) {
  if (!message || depth > 12 || message.isAttachment) return '';
  const type = message.headers?.contentType?.type || message.contentType;
  if (type === 'text/html' && typeof message.body === 'string' && !message.name &&
      !/^attachment\b/i.test(message.headers?.['content-disposition']?.[0] || '')) return message.body;
  if (type && !type.startsWith('multipart/') && depth !== 0 || type === 'multipart/encrypted') return '';
  for (const part of message.subParts || message.parts || []) {
    const html = gmMarkupHtmlPart(part, depth + 1);
    if (html) return html;
  }
  return '';
}

function gmMarkupStatus(value) {
  const status = /^https?:\/\/schema\.org\/(?:Order|Payment)([A-Z][a-zA-Z]*)$/.exec(value);
  if (status) return gmText(status[1].replace(/([a-z])([A-Z])/g, '$1 $2'));
  return value;
}

function gmMarkupDisplay(value) {
  // Preserve the local wall time supplied by the hotel or airline.
  const date = /^(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d)(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/.exec(value);
  if (!date) return value;
  const day = new Date(date[1] + 'T00:00Z');
  if (isNaN(day) || day.toISOString().slice(0, 10) !== date[1]) return value;
  return day.toLocaleDateString(typeof gmDateLocale === 'function' ? gmDateLocale() : undefined, { day:'numeric', month:'short', year:'numeric', timeZone:'UTC' }) +
    (date[2] ? ' · ' + date[2] : '');
}

const GM_MARKUP_ICONS = {
  Order: 'M4 8h16l1 13H3L4 8zm4 2V6a4 4 0 0 1 8 0v4',
  ParcelDelivery: 'M2 5h12v12H8m-4 0H2V5m12 4h4l4 5v3h-2m-4 0h-2M8 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0m12 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  HotelReservation: 'M2 19V5m0 11h20v3m-12-3V9h8q4 0 4 4v3M8 11a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  FlightReservation: 'M10 10V4a2 2 0 0 1 4 0v6l8 5v2l-8-2v4l2 2v1l-4-1-4 1v-1l2-2v-4l-8 2v-2z',
  Invoice: 'M5 2h14v19l-4-2-3 2-3-2-4 2zM9 7h6m-6 4h6m-6 4h3',
};

function gmRenderEmailMarkup(region, cards, isCurrent = () => true) {
  region.replaceChildren();
  region.hidden = !cards.length;
  const doc = region.ownerDocument;
  const element = (tag, text) => {
    const node = doc.createElementNS('http://www.w3.org/1999/xhtml', tag);
    if (text) node.textContent = text;
    return node;
  };
  for (const { type, title, fields, actions } of cards) {
    const card = element('section');
    const icon = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('width', '20');
    icon.setAttribute('height', '20');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('aria-hidden', 'true');
    const path = doc.createElementNS(icon.namespaceURI, 'path');
    path.setAttribute('d', GM_MARKUP_ICONS[type] || 'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4');
    icon.append(path);
    const expandable = fields.length > 1 || (fields.length && gmMarkupDisplay(fields[0][1]) !== fields[0][1]);
    const summary = element(expandable ? 'button' : 'div');
    summary.className = 'gm-markup-summary';
    const values = fields.map(([, value]) => gmMarkupDisplay(value));
    summary.append(element('strong', [title, values[0]].filter(Boolean).join(' · ')));
    if (values.length > 1) summary.append(element('small', values.slice(1, 4).join(' · ')));
    card.append(icon, summary);
    if (expandable) {
      const list = element('dl');
      for (const [label, value] of fields) list.append(element('dt', label), element('dd', value));
      list.hidden = true;
      summary.type = 'button';
      summary.setAttribute('aria-expanded', 'false');
      summary.addEventListener('click', () => {
        list.hidden = !list.hidden;
        summary.setAttribute('aria-expanded', String(!list.hidden));
      });
      card.append(list);
    }
    for (const { label, url, destination } of actions) {
      const group = element('div');
      group.className = 'gm-markup-action';
      const button = element('button', label);
      button.setAttribute('aria-label', label + ' · ' + destination);
      button.type = 'button';
      button.title = url;
      button.addEventListener('click', event => {
        if (!event.isTrusted || !isCurrent()) return;
        ChromeUtils.importESModule('resource:///modules/LinkHelper.sys.mjs').openLinkExternally(url);
      });
      group.append(button, element('small', destination));
      card.append(group);
    }
    region.append(card);
  }
}

function gmEmailMarkupRegion(before) {
  const doc = before.ownerDocument;
  const region = doc.createElementNS('http://www.w3.org/1999/xhtml', 'aside');
  region.className = 'gm-email-markup';
  region.hidden = true;
  region.setAttribute('aria-label', gmText('Structured details from this email'));
  const styles = doc.createElementNS('http://www.w3.org/1999/xhtml', 'style');
  styles.textContent = `
    .gm-email-markup[hidden], .gm-email-markup [hidden] { display:none !important }
    .gm-email-markup {
      --accent:light-dark(#0b57d0,#a8c7fa); --tint:light-dark(#eaf2ff,#263951);
      --line:color-mix(in srgb,currentColor 17%,transparent);
      display:block; margin:8px 0 16px; max-inline-size:760px; min-inline-size:0;
      border:1px solid var(--line); border-radius:16px; font:14px/1.4 system-ui,sans-serif;
      color:inherit; overflow-wrap:anywhere;
    }
    .gm-email-markup.gm-markup-native { margin-inline:16px; max-block-size:35vh; overflow:auto }
    .gm-email-markup section { display:flex; align-items:center; flex-wrap:wrap; gap:8px 12px; padding:10px 16px }
    .gm-email-markup section + section { border-block-start:1px solid var(--line) }
    .gm-email-markup svg { box-sizing:content-box; width:20px; height:20px; padding:9px;
      background:var(--tint); color:var(--accent); border-radius:50%; fill:none; stroke:currentColor;
      stroke-width:1.7; stroke-linejoin:round; stroke-linecap:round }
    .gm-email-markup button { appearance:none; margin:0; padding:0; border:0; box-shadow:none;
      background:transparent; color:inherit; font:inherit; cursor:pointer; white-space:normal; min-width:0 }
    .gm-email-markup button:focus-visible { outline:2px solid var(--accent); outline-offset:3px }
    .gm-email-markup .gm-markup-summary { display:block; flex:1 1 180px; min-inline-size:0; text-align:start }
    .gm-email-markup strong { font-weight:600 }
    .gm-email-markup button strong::after { content:''; display:inline-block; width:6px; height:6px;
      border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:rotate(45deg); margin:0 9px 3px }
    .gm-email-markup button[aria-expanded=true] strong::after { transform:rotate(225deg); margin-bottom:0 }
    .gm-email-markup button:hover strong { color:var(--accent) }
    .gm-email-markup small { display:block; font-size:12px; opacity:.78; margin-top:2px }
    .gm-email-markup .gm-markup-summary small { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
    .gm-email-markup .gm-markup-action { margin-inline-start:auto; max-width:100%; text-align:center }
    .gm-email-markup .gm-markup-action button { border:1px solid var(--line); border-radius:24px;
      color:var(--accent); padding:6px 16px; font-weight:600; font-size:13px; max-width:100% }
    .gm-email-markup .gm-markup-action button:hover { background:var(--tint); border-color:var(--accent) }
    .gm-email-markup dl { order:1; flex:1 0 100%; display:grid; grid-template-columns: minmax(0,auto) 1fr;
      gap:5px 18px; margin:4px 0; font-size:13px }
    .gm-email-markup dt { opacity:.75 }
    .gm-email-markup dd { margin:0; unicode-bidi:isolate }
  `;
  // The conversation lives in a shadow root. Keep the stylesheet in the
  // same tree as its region, including when a detached card is mounted.
  before.before(styles, region);
  return { region, close() { region.remove(); styles.remove(); } };
}

async function gmLoadEmailMarkup(doc, header) {
  if (!header || header.messageSize > 2 * 1024 * 1024 ||
      header.flags & Ci.nsMsgMessageFlags.Partial ||
      Services.prefs.getIntPref('mailnews.display.html_as', 0) !== 0) return [];
  const { MsgHdrProcessor } = ChromeUtils.importESModule('resource:///modules/ExtensionMessages.sys.mjs');
  const message = await new MsgHdrProcessor(header).getOriginalTree();
  return gmParseEmailMarkup(doc, gmMarkupHtmlPart(message));
}

let gmEmailMarkupEnabled = false;
const gmEmailMarkupViews = new Set();
function gmSetEmailMarkupEnabled(enabled) {
  if (gmEmailMarkupEnabled === (enabled === true)) return;
  gmEmailMarkupEnabled = enabled === true;
  for (const refresh of gmEmailMarkupViews) refresh();
}

// Do not parse HTML or fetch MIME for markup until the user opts in.
// Invalidating the revision also cancels stale renders and action callbacks.
function gmWatchEmailMarkup(before, load, isCurrent, commit = update => update(), native = false) {
  let view = null, revision = 0;
  function clear() {
    revision++;
    view?.close();
    view = null;
  }
  async function refresh() {
    clear();
    if (!gmEmailMarkupEnabled || !isCurrent()) return;
    const ticket = revision;
    const current = () => revision === ticket && gmEmailMarkupEnabled && isCurrent();
    try {
      const cards = await load();
      if (!cards.length || !current()) return;
      commit(() => {
        if (!current()) return;
        view = gmEmailMarkupRegion(before);
        if (native) view.region.classList.add('gm-markup-native');
        gmRenderEmailMarkup(view.region, cards, current);
      });
    } catch (_) {
      if (revision === ticket) clear();
    }
  }
  gmEmailMarkupViews.add(refresh);
  const stopLanguage = gmOnLanguageChange(refresh);
  refresh();
  return { close() {
    gmEmailMarkupViews.delete(refresh);
    stopLanguage();
    clear();
  } };
}

function installNativeEmailMarkup(win) {
  const doc = win.document;
  const pane = doc.getElementById('messagepane');
  if (!pane || !Array.isArray(win.gMessageListeners)) return null;
  let view = null, shownURI = null;
  function clear() {
    view?.close();
    view = null;
    shownURI = null;
  }
  function update() {
    const header = win.gMessage, uri = win.gMessageURI;
    if (uri === shownURI) return;
    clear();
    if (!header || !uri) return;
    shownURI = uri;
    view = gmWatchEmailMarkup(pane, () => gmLoadEmailMarkup(doc, header),
      () => uri === win.gMessageURI, undefined, true);
  }
  const listener = { onStartHeaders: clear, onEndHeaders() {}, onEndAttachments() {} };
  const listeners = win.gMessageListeners;
  listeners.push(listener);
  win.addEventListener('MsgLoaded', update);
  if (win.gMessage && doc.readyState === 'complete') update();
  return { close() {
    clear();
    win.removeEventListener('MsgLoaded', update);
    const index = listeners.indexOf(listener);
    if (index >= 0) listeners.splice(index, 1);
  } };
}
