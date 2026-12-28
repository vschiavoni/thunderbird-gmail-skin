// Gmail delivers every dotted or +tagged spelling of an address to one mailbox.
function personalMailbox(email) {
  const address=String(email || '').toLowerCase(),match=address.match(/^([^@+]+)(?:\+[^@]*)?@(?:gmail|googlemail)\.com$/);
  return match?match[1].replace(/\./g,'')+'@gmail.com':address;
}
