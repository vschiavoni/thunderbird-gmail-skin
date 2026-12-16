const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const scope = vm.createContext({ URL, gmText: text => text });
vm.runInContext(fs.readFileSync('thunder-g/email-markup.js', 'utf8'), scope);
const plain = value => JSON.parse(JSON.stringify(value));

test('Gmail JSON-LD produces order and delivery details and explicit web actions', () => {
  const [order] = scope.gmMarkupJsonEntities({
    '@context': 'https://schema.org',
    '@type': 'Order',
    orderNumber: 'T-123',
    merchant: { name: 'Demo Shop' },
    potentialAction: { '@type': 'ViewAction', name: 'View order', url: 'https://example.com/orders/T-123' },
  });
  const card = plain(scope.gmMarkupCard(order));
  assert.deepEqual(card.fields, [['Order number', 'T-123'], ['Merchant', 'Demo Shop']]);
  assert.deepEqual(card.actions, [{
    label: 'View order', destination: 'example.com', url: 'https://example.com/orders/T-123',
  }]);
  const parcel = plain(scope.gmMarkupCard({
    '@type': 'ParcelDelivery', trackingNumber: 'P-456', trackingUrl: 'https://example.com/track/P-456',
  }));
  assert.deepEqual(parcel.fields, [['Tracking number', 'P-456']]);
  assert.equal(parcel.actions[0].label, 'Track package');
});

test('accepts schema graphs and rejects unknown contexts', () => {
  const result = scope.gmMarkupJsonEntities({
    '@context': 'http://schema.org',
    '@graph': [
      { '@type': 'FlightReservation', reservationFor: { flightNumber: '321', departureAirport: { iataCode: 'FCO' } } },
      { '@context': 'https://example.com/schema', '@type': 'Order', orderNumber: 'ignore' },
    ],
  });
  const cards = result.map(scope.gmMarkupCard).filter(Boolean);
  assert.equal(cards.length, 1);
  assert.deepEqual(plain(cards[0].fields), [['Flight', '321'], ['From', 'FCO']]);
  assert.equal(scope.gmMarkupCard({ '@type': 'constructor' }), null);
});

test('never surfaces handler endpoints, POST targets or unsafe URLs', () => {
  const entity = {
    '@type': 'EmailMessage',
    potentialAction: [
      { '@type': 'ConfirmAction', handler: { url: 'https://example.com/confirm' } },
      { '@type': 'SaveAction', url: 'https://example.com/save' },
      { '@type': 'ViewAction', url: 'javascript:alert(1)' },
      { '@type': 'ViewAction', url: '//example.com/path' },
      { '@type': 'ViewAction', url: 'https://example.com@elsewhere.invalid/' },
      { '@type': 'ViewAction', url: 'https://example.com/{id}' },
      { '@type': 'ViewAction', url: 'https://example.com/redirect', target: {
        httpMethod: 'POST', urlTemplate: 'https://example.com/submit',
      } },
      { '@type': 'TrackAction', target: { httpMethod: 'GET', urlTemplate: 'https://example.com/track' } },
    ],
  };
  assert.deepEqual(plain(scope.gmMarkupCard(entity).actions), [{
    label: 'Track package', url: 'https://example.com/track', destination: 'example.com',
  }]);
});

test('reads HTML body parts without scanning attached or encrypted messages', () => {
  const embedded = { contentType: 'text/html', body: 'embedded' };
  const message = { parts: [
    { contentType: 'message/rfc822', parts: [embedded] },
    { contentType: 'multipart/encrypted', parts: [embedded] },
    { contentType: 'text/html', body: 'attached', headers: { 'content-disposition': ['attachment'] } },
    { contentType: 'multipart/alternative', parts: [
      { contentType: 'text/plain', body: 'plain' },
      { contentType: 'text/html', body: '<p>message</p>' },
    ] },
  ] };
  assert.equal(scope.gmMarkupHtmlPart(message), '<p>message</p>');
});

test('reads nested Schema.org microdata and excludes properties owned by another scope', () => {
  const root = makeNode({ itemscope: '', itemtype: 'https://schema.org/HotelReservation' });
  const hotel = makeNode({ itemscope: '', itemtype: 'https://schema.org/LodgingBusiness', itemprop: 'reservationFor' }, root);
  const name = makeNode({ itemprop: 'name', content: 'Demo Hotel' }, hotel);
  const date = makeNode({ itemprop: 'checkinTime', datetime: '2027-02-04T14:00:00+01:00' }, root);
  root.children = [hotel, name, date];
  hotel.children = [name];
  assert.deepEqual(plain(scope.gmMarkupCard(scope.gmMarkupMicrodata(root)).fields), [
    ['Hotel', 'Demo Hotel'], ['Check-in', '2027-02-04T14:00:00+01:00'],
  ]);

  function makeNode(attributes, parentElement = null) {
    return {
      parentElement, children: [],
      getAttribute: key => attributes[key] ?? null,
      hasAttribute: key => Object.hasOwn(attributes, key),
      querySelectorAll() { return this.children; },
      closest() { return this.hasAttribute('itemscope') ? this : parentElement?.closest(); },
    };
  }
});

test('retains JSON-LD for the inert HTML parser without retaining executable scripts', () => {
  const html = `<!-- <script type=application/ld+json>{"ignored":1}</script> -->
    <style>.sample {content:'<script type=application/ld+json>bad</script>'}</style>
    <script data-type="application/ld+json">doNotRun()</script>
    <script data-note="a > b" type="application/ld+json">{"ok":true}</script>`;
  const { inertHtml, blocks } = scope.gmExtractMarkupScripts(html, 'test');
  assert.deepEqual(plain(blocks), ['{"ok":true}']);
  assert.ok(inertHtml.includes('<span data-gm-markup="test-0"></span>'));
  assert.ok(!inertHtml.includes('doNotRun'));
});

test('summary formats schema status and preserves departure wall time', () => {
  assert.equal(scope.gmMarkupStatus('https://schema.org/OrderProcessing'), 'Processing');
  assert.match(scope.gmMarkupDisplay('2027-01-07T16:00:00+01:00'), /16:00$/);
  assert.equal(scope.gmMarkupDisplay('2027-02-30'), '2027-02-30');
});

test('invoice wording alone does not generate a summary', () => {
  const html = '<p>Invoice total: CHF 30.00</p>';
  assert.deepEqual(plain(scope.gmParseEmailMarkup(null, html, 'Invoice')), []);
  assert.equal(scope.gmMarkupCard({ '@type': 'Organization', name: 'Example' }), null);
});

test('structured invoice summary puts the price before provider and date', () => {
  const card = scope.gmMarkupCard({ '@type':'Invoice', provider:{name:'Example'},
    totalPaymentDue:{price:42, priceCurrency:'EUR'}, paymentDue:'2027-01-10' });
  assert.equal(card.fields[0][1], '42 EUR');
});

test('markup styles follow the message into its own shadow tree and are removed with it', () => {
  const siblings = [];
  const ownerDocument = {createElementNS(_, tag) {
    return {tag, setAttribute(){}, remove(){siblings.splice(siblings.indexOf(this), 1);}};
  }};
  const view = scope.gmEmailMarkupRegion({ownerDocument, before(...nodes){ siblings.push(...nodes); }});
  assert.deepEqual(siblings.map(node => node.tag), ['style','aside']);
  assert.match(siblings[0].textContent, /\.gm-email-markup svg/);
  view.close();
  assert.equal(siblings.length, 0);
});

test('markup is opt-in, disabling invalidates pending work and removes live summaries', async () => {
  let loads = 0, rendered = 0, removed = 0, finish;
  const runtime = vm.createContext({gmOnLanguageChange: () => () => {}});
  vm.runInContext(fs.readFileSync('thunder-g/email-markup.js','utf8'), runtime);
  runtime.gmEmailMarkupRegion = () => ({region:{}, close(){removed++;}});
  runtime.gmRenderEmailMarkup = () => rendered++;
  const view = runtime.gmWatchEmailMarkup({}, () => {
    loads++;
    return new Promise(resolve => { finish = resolve; });
  }, () => true);
  runtime.gmSetEmailMarkupEnabled('true');
  assert.equal(loads, 0);
  runtime.gmSetEmailMarkupEnabled(true);
  assert.equal(loads, 1);
  runtime.gmSetEmailMarkupEnabled(false);
  finish([{}]);
  await new Promise(setImmediate);
  assert.equal(rendered, 0);
  runtime.gmSetEmailMarkupEnabled(true);
  finish([{}]);
  await new Promise(setImmediate);
  assert.equal(rendered, 1);
  runtime.gmSetEmailMarkupEnabled(false);
  assert.equal(removed, 1);
  view.close();
  runtime.gmSetEmailMarkupEnabled(true);
  assert.equal(loads, 2);
});

test('order fixture contains the Gmail order fields and one localized action', () => {
  const html = fs.readFileSync('tests/fixtures/email-markup.eml','utf8');
  const [block] = scope.gmExtractMarkupScripts(html, 'demo').blocks;
  const order = scope.gmMarkupJsonEntities(JSON.parse(block)).find(item => item['@type'] === 'Order');
  const offer = order.acceptedOffer;
  assert.ok(order.merchant.name && order.orderNumber && offer.itemOffered.name);
  assert.equal(offer.eligibleQuantity.value, 1);
  assert.equal(new URL(offer.itemOffered.image).protocol, 'https:');
  assert.equal(new URL(offer.itemOffered.url).protocol, 'https:');
  assert.equal(order.priceSpecification.validFrom, order.orderDate);
  assert.equal(order.priceSpecification.price, order.price);
  assert.equal(order.priceSpecification.priceCurrency, order.priceCurrency);
  assert.equal(offer.price, order.price);
  assert.equal(offer.priceCurrency, order.priceCurrency);
  const catalogs = Object.fromEntries(['en','it'].map(lang =>
    [lang, JSON.parse(fs.readFileSync('thunder-g/_locales/'+lang+'/messages.json','utf8'))]));
  const runtime = vm.createContext({ URL, THUNDER_G_CATALOGS:catalogs });
  for (const file of ['localization','email-markup']) vm.runInContext(fs.readFileSync('thunder-g/'+file+'.js','utf8'),runtime);
  runtime.gmSetLanguage('it');
  assert.equal(runtime.gmText('Enable email markup support'), 'Abilita il supporto per il markup delle email');
  const card = runtime.gmMarkupCard(order);
  assert.equal(card.title, 'Ordine');
  assert.deepEqual(plain(card.fields.find(([label]) => label === 'Stato')), ['Stato','In elaborazione']);
  assert.equal(card.actions.length, 1);
  assert.equal(card.actions[0].label, 'Vedi ordine');
  assert.equal(card.actions[0].url, order.url);
  assert.deepEqual(plain(card.fields.at(-1)), ['Totale','12.50 EUR']);
});

test('expanded order and payment details use readable statuses without changing merchant data', () => {
  const url = 'http://schema.org/OrderProcessing';
  const order = scope.gmMarkupCard({'@type':'Order', merchant:{name:url}, orderStatus:url});
  assert.deepEqual(plain(order.fields), [['Merchant', url], ['Status','Processing']]);
  const invoice = scope.gmMarkupCard({'@type':'Invoice', paymentStatus:'https://schema.org/PaymentComplete'});
  assert.deepEqual(plain(invoice.fields), [['Status','Complete']]);
  assert.equal(scope.gmMarkupStatus('Awaiting pickup'), 'Awaiting pickup');
});
