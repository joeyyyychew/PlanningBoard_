const TZ = 'Asia/Kuala_Lumpur';
const DEFAULT_ACCOUNT = 'fb108701968299986';
const MAX_CONTACTS_PER_EVENT = 50;
const MAX_EVENTS_PER_DAY = 80;
const MAX_COMPACT_CONTACTS_PER_TYPE = 20;
const MAX_COMPACT_EVENTS_PER_DAY = 12;
const MAX_ORDER_ENTRIES_PER_DAY = 120;
const MAX_ORDER_ENTRIES_AFTER_QUOTA = 80;
const MAX_DAY_CACHE_AGE_DAYS = 21;
const ORDER_SHEET_ID = '1py5YznTXAD6TU9onEaa12MXWhLCUngQ5PDSTfD4Q_JQ';
const BROADCAST_SHEET_ID = '1kyNfmPbTQ39Bg5Nn2Eqtz5r-x7cdYmcM7dd6XZT8bwU';
const BROADCAST_SHEET_NAME = 'JULY Broadcast Planning';
const BROADCAST_DASHBOARD_STORE_KEY = 'broadcast_dashboard_store_v1';
const BROADCAST_DEFAULT_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1kyNfmPbTQ39Bg5Nn2Eqtz5r-x7cdYmcM7dd6XZT8bwU/edit?gid=1673664470#gid=1673664470';
const BROADCAST_CAMPAIGN_TRACKING_STORE_KEY = 'broadcast_campaign_tracking_store_v1';
const PAYMENT_LINK_LIBRARY_STORE_KEY = 'payment_link_library_v1';
const PAYMENT_LINK_SOURCE_SHEET_ID = '1JCNs80hbagQj4JznWq5qTXcafEFqT6TMiW_WzSUGCLw';
const ORDER_MONTH_SHEETS = {
  0: 'Order Jan',
  1: 'Order Feb',
  2: 'Order Mar',
  3: 'Order Apr',
  4: 'Order May',
  5: 'Order June',
  6: 'Order July',
  7: 'Order Aug',
  8: 'Order Sep',
  9: 'Order Oct',
  10: 'Order Nov',
  11: 'Order Dec'
};
const MONTH_ABBREVIATIONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'June', 'July', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];
const ORDER_MONTH_SHEET_GIDS = {
  0: '1376338968',
  1: '1263496879',
  2: '1143781812',
  3: '1289557819',
  4: '1957679479',
  5: '1827266133',
  6: '1222127904',
  8: '1989301272'
};

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function authorized_(e) {
  const expected = PropertiesService.getScriptProperties().getProperty('INGEST_KEY');
  return expected && e && e.parameter && e.parameter.key === expected;
}

function safe_(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

function dayKey_(account, date) {
  return 'DAY_' + safe_(account) + '_' + date;
}

function stateKey_(account, contactId) {
  return 'CONTACT_' + safe_(account) + '_' + safe_(contactId);
}

function contactKeys_(contact) {
  if (!contact) return [];
  const values = [
    contact.id,
    contact.contact_id,
    contact.subscriber_id,
    contact.phone,
    contact.whatsapp_id,
    contact.wa_id,
    contact.inbox,
    contact.inbox_url,
    contact.live_chat_url,
    contact.name
  ];
  return values
    .map(function(value) { return String(value || '').trim().toLowerCase(); })
    .filter(function(value) { return !placeholderValue_(value); })
    .filter(Boolean);
}

function placeholderValue_(value) {
  const text = String(value || '').trim().toLowerCase();
  return !text ||
    text === 'no field selected' ||
    /^\{[^{}]+\}$/.test(text) ||
    /^\{\{[^{}]+\}\}$/.test(text) ||
    text.indexOf('subscriber.') >= 0 ||
    text.indexOf('contact id') >= 0 ||
    text.indexOf('full name') >= 0 ||
    text.indexOf('last text input') >= 0;
}

function contactKey_(contact) {
  const keys = contactKeys_(contact);
  return keys[0] || '';
}

function sameContact_(a, b) {
  const aKeys = contactKeys_(a);
  const bKeys = contactKeys_(b);
  if (!aKeys.length || !bKeys.length) return false;
  return aKeys.some(function(key) { return bKeys.indexOf(key) >= 0; });
}

function emptyDay_(account, date) {
  return {account: account, date: date, counts: {}, contacts: {}, events: [], updated_at: ''};
}

function readDay_(account, date) {
  const raw = PropertiesService.getScriptProperties().getProperty(dayKey_(account, date));
  return raw ? JSON.parse(raw) : emptyDay_(account, date);
}

function saveDay_(day) {
  const props = PropertiesService.getScriptProperties();
  const key = dayKey_(day.account, day.date);
  try {
    props.setProperty(key, JSON.stringify(compactDayRecord_(day)));
  } catch (err) {
    if (String(err && err.message || err).indexOf('property storage quota') < 0) throw err;
    pruneScriptStorage_();
    props.setProperty(key, JSON.stringify(compactDayRecord_(day, true)));
  }
}

function contactFrom_(body, now) {
  const nested = body.contact || body.subscriber || {};
  const firstName = body.first_name || nested.first_name || '';
  const lastName = body.last_name || nested.last_name || '';
  const rawTags = body.tags || nested.tags || body.tag || body.tag_name || '';
  const tags = Array.isArray(rawTags) ? rawTags.map(function(tag) {
      return typeof tag === 'object' ? String(tag.name || tag.title || tag.id || '') : String(tag);
    }).filter(Boolean)
    : String(rawTags).split(',').map(item => item.trim()).filter(Boolean);
  return {
    id: String(body.contact_id || body.subscriber_id || body.id || nested.id || ''),
    name: String(body.contact_name || body.full_name || body.name || nested.name ||
      [firstName, lastName].filter(Boolean).join(' ')),
    phone: String(body.phone || body.whatsapp_id || body.wa_id || nested.phone || nested.whatsapp_id || nested.wa_id || ''),
    channel: String(body.channel || body.type || nested.channel || ''),
    returning: body.returning === true || body.returning === 'true' || body.is_returning === true || body.is_returning === 'true',
    inbox: String(body.inbox || body.inbox_url || body.chat_url || body.live_chat_url || nested.live_chat_url || ''),
    text: String(body.text || body.message || body.last_text_input || body.last_input || body.last_input_text || nested.last_input_text || body.note || ''),
    tags: tags,
    at: now.toISOString()
  };
}

function addContact_(day, type, contact) {
  day.contacts[type] = day.contacts[type] || [];
  if (!contactKeys_(contact).length) return false;
  const key = contactKey_(contact);
  day.contacts[type] = day.contacts[type].filter(item => !sameContact_(item, contact));
  day.contacts[type].unshift(contact);
  day.contacts[type] = day.contacts[type].slice(0, MAX_CONTACTS_PER_EVENT);
  return true;
}

function removeContact_(day, type, contact) {
  const probe = typeof contact === 'object' ? contact : { id: contact, name: contact, inbox: contact, phone: contact };
  day.contacts[type] = (day.contacts[type] || []).filter(item => {
    return !sameContact_(item, probe);
  });
  day.counts[type] = (day.contacts[type] || []).length;
}

function removePendingFromStoredDays_(account, contact, currentDate) {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  const prefix = 'DAY_' + safe_(account) + '_';
  Object.keys(all).forEach(function(key) {
    if (key.indexOf(prefix) !== 0) return;
    const day = JSON.parse(all[key] || '{}');
    if (!day || !day.date || String(day.date) > String(currentDate)) return;
    const before = (day.contacts && day.contacts.pending || []).length;
    removeContact_(day, 'pending', contact);
    const after = (day.contacts && day.contacts.pending || []).length;
    if (after !== before) {
      day.updated_at = new Date().toISOString();
      saveDay_(day);
    }
  });
}

function normalizedType_(body, rawType) {
  const text = String([
    body.text,
    body.message,
    body.tag,
    body.tag_name,
    body.source,
    body.flow,
    body.step,
    body.blocker
  ].filter(Boolean).join(' ')).toLowerCase();
  const type = String(rawType || '').toLowerCase().replace(/[^a-z0-9_ -]/g, '').replace(/[ -]+/g, '_');
  if (['pm', 'new_pm', 'subscribed', 'pm_subscribed', 'new_contact', 'subscriber_created'].indexOf(type) >= 0) return 'pm_subscribed';
  if (['pending', 'pending_added', 'pending_payment'].indexOf(type) >= 0) return 'pending';
  if (type === 'tag_added' && text.indexOf('pending') >= 0) return 'pending';
  if (['after_payment', 'ao', 'order_completed', 'completed_order'].indexOf(type) >= 0 ||
      /after[_\s-]*payment|after payment flow|ao\s*flow|main payment flow/.test(text)) return 'after_payment';
  if (['customer_message', 'message', 'inbox_message', 'reply'].indexOf(type) >= 0 || body.direction === 'in') return 'customer_message';
  if (['page_reply', 'admin_reply', 'agent_reply'].indexOf(type) >= 0 || body.direction === 'out') return 'page_reply';
  if (type === 'tag_added') return 'tag_added';
  return type || 'event';
}

function addEvent_(day, type, contact, body, now) {
  day.events = day.events || [];
  day.events.unshift({
    type: type,
    contact_id: contact.id,
    name: contact.name,
    phone: contact.phone,
    inbox: contact.inbox,
    text: contact.text,
    tags: contact.tags || [],
    blocker: String(body.blocker || body.reason || body.category || ''),
    source: String(body.source || body.flow || body.step || ''),
    occurred_at: String(body.occurred_at || body.event_time || body.created_at || now.toISOString())
  });
  day.events = day.events.slice(0, MAX_EVENTS_PER_DAY);
}

function compactContactRecord_(contact) {
  contact = contact || {};
  return {
    id: String(contact.id || contact.contact_id || contact.subscriber_id || ''),
    name: String(contact.name || contact.contact_name || contact.full_name || ''),
    phone: String(contact.phone || contact.whatsapp_id || contact.wa_id || ''),
    channel: String(contact.channel || ''),
    returning: contact.returning === true,
    inbox: String(contact.inbox || contact.inbox_url || contact.live_chat_url || ''),
    text: String(contact.text || contact.message || contact.last_text_input || ''),
    tags: (contact.tags || []).slice(0, 8),
    at: String(contact.at || '')
  };
}

function compactEventRecord_(event) {
  event = event || {};
  return {
    type: String(event.type || event.event_type || ''),
    contact_id: String(event.contact_id || event.id || ''),
    name: String(event.name || ''),
    phone: String(event.phone || ''),
    inbox: String(event.inbox || ''),
    text: String(event.text || ''),
    tags: (event.tags || []).slice(0, 8),
    blocker: String(event.blocker || ''),
    source: String(event.source || ''),
    occurred_at: String(event.occurred_at || event.at || '')
  };
}

function compactDayRecord_(day, aggressive) {
  day = day || {};
  const limitContacts = aggressive ? 20 : MAX_COMPACT_CONTACTS_PER_TYPE;
  const limitEvents = aggressive ? 10 : MAX_COMPACT_EVENTS_PER_DAY;
  const compact = {
    account: String(day.account || ''),
    date: String(day.date || ''),
    counts: day.counts || {},
    contacts: {},
    events: (day.events || []).slice(0, limitEvents).map(compactEventRecord_),
    updated_at: String(day.updated_at || '')
  };
  const contacts = day.contacts || {};
  Object.keys(contacts).forEach(function(type) {
    compact.contacts[type] = (contacts[type] || []).slice(0, limitContacts).map(compactContactRecord_);
  });
  return compact;
}

function setContactState_(key, state) {
  if (!key) return;
  try {
    PropertiesService.getScriptProperties().setProperty(key, JSON.stringify(state || {}));
  } catch (err) {
    if (String(err && err.message || err).indexOf('property storage quota') < 0) throw err;
    pruneScriptStorage_();
    try {
      PropertiesService.getScriptProperties().setProperty(key, JSON.stringify(state || {}));
    } catch (ignored) {
      // Contact state is only an optimization. Stored DAY records are still the source of truth.
    }
  }
}

function addPmTags_(day, contact) {
  const tags = (contact.tags || []).map(item => String(item).toLowerCase());
  const joined = tags.join(' ');
  if (joined.indexOf('rm4.90') >= 0 || joined.indexOf('drink') >= 0 || joined.indexOf('collagen drinks') >= 0) {
    addContact_(day, 'collagen_drinks', contact);
    day.counts.collagen_drinks = (day.contacts.collagen_drinks || []).length;
  }
  if (joined.indexOf('free testing') >= 0 || joined.indexOf('freetesting') >= 0) {
    addContact_(day, 'free_testing', contact);
    day.counts.free_testing = (day.contacts.free_testing || []).length;
  }
  if (joined.indexOf("don't disturb") >= 0 || joined.indexOf('dont disturb') >= 0 || joined.indexOf('do not disturb') >= 0) {
    addContact_(day, 'dont_disturb', contact);
    day.counts.dont_disturb = (day.contacts.dont_disturb || []).length;
  }
}

function value_(order, key) {
  return order && Object.prototype.hasOwnProperty.call(order, key) ? order[key] : '';
}

function monthIndexFromDate_(dateValue) {
  const raw = String(dateValue || '').trim();
  const slash = raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (slash) return Number(slash[2]) - 1;
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return Number(iso[2]) - 1;
  return Number(Utilities.formatDate(new Date(), TZ, 'M')) - 1;
}

function orderSheetFor_(spreadsheet, order) {
  const monthIndex = monthIndexFromDate_(value_(order, 'F · Date'));
  if (isCollagenDrinkOrder_(order)) {
    const collagenSheet = collagenDrinkSheetForMonth_(spreadsheet, monthIndex);
    if (collagenSheet) return collagenSheet;
    throw new Error('collagen_drink_sheet_tab_not_found_Collagen Drink ' + MONTH_ABBREVIATIONS[monthIndex]);
  }
  const byMonth = orderSheetForMonth_(spreadsheet, monthIndex);
  if (byMonth) return byMonth;
  const preferred = ORDER_MONTH_SHEETS[monthIndex];
  throw new Error('order_sheet_tab_not_found_' + preferred);
}

function isCollagenDrinkOrder_(order) {
  return String(value_(order, 'Order Type') || '').trim().toUpperCase() === 'COLLAGEN_DRINKS';
}

function isCollagenDrinkSheet_(sheet) {
  return /^Collagen Drink\s+/i.test(String(sheet && sheet.getName() || ''));
}

function collagenDrinkSheetForMonth_(spreadsheet, monthIndex) {
  const month = MONTH_ABBREVIATIONS[monthIndex];
  return month ? spreadsheet.getSheetByName('Collagen Drink ' + month) : null;
}

function collagenDrinkSheetForDate_(spreadsheet, dateValue) {
  return collagenDrinkSheetForMonth_(spreadsheet, monthIndexFromDate_(dateValue));
}

function orderLayoutForSheet_(sheet) {
  if (isCollagenDrinkSheet_(sheet)) {
    return {kind:'collagen', width:17, receiptColumn:44}; // D:T, AR
  }
  return {kind:'standard', width:16, receiptColumn:37}; // D:S, AK
}

function clearOrderRow_(sheet, row) {
  const layout = orderLayoutForSheet_(sheet);
  sheet.getRange(row, 4, 1, layout.width).clearContent();
  sheet.getRange(row, layout.receiptColumn).clearContent();
}

function orderSheetForMonth_(spreadsheet, monthIndex) {
  const gid = String(ORDER_MONTH_SHEET_GIDS[monthIndex] || '').trim();
  if (gid) {
    const sheets = spreadsheet.getSheets();
    for (let index = 0; index < sheets.length; index++) {
      if (String(sheets[index].getSheetId()) === gid) return sheets[index];
    }
  }
  const preferred = ORDER_MONTH_SHEETS[monthIndex];
  const sheet = preferred ? spreadsheet.getSheetByName(preferred) : null;
  if (sheet) return sheet;
  return null;
}

function orderSheetForDate_(spreadsheet, dateValue) {
  return orderSheetForMonth_(spreadsheet, monthIndexFromDate_(dateValue));
}

function orderSheetByNameOrDate_(spreadsheet, sheetName, dateValue) {
  const named = String(sheetName || '').trim();
  if (named) {
    const sheet = spreadsheet.getSheetByName(named);
    if (sheet) return sheet;
  }
  return orderSheetForDate_(spreadsheet, dateValue);
}

function normalizeOrderDate_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value)) {
    return Utilities.formatDate(value, TZ, 'dd/MM/yyyy');
  }
  const raw = String(value || '').trim();
  const slash = raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (slash) {
    const year = slash[3].length === 2 ? '20' + slash[3] : slash[3];
    return slash[1].padStart(2, '0') + '/' + slash[2].padStart(2, '0') + '/' + year;
  }
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return iso[3] + '/' + iso[2] + '/' + iso[1];
  return raw;
}

function orderDateKey_(value) {
  const normalized = normalizeOrderDate_(value);
  const slash = String(normalized || '').match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (slash) {
    const year = slash[3].length === 2 ? '20' + slash[3] : slash[3];
    return year + '-' + slash[2].padStart(2, '0') + '-' + slash[1].padStart(2, '0');
  }
  const iso = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}

function orderEntriesKey_(dateKey) {
  return 'ORDER_ENTRIES_' + String(dateKey || '').replace(/[^0-9-]/g, '');
}

function readOrderEntriesStore_(dateKey) {
  const raw = PropertiesService.getScriptProperties().getProperty(orderEntriesKey_(dateKey));
  return raw ? JSON.parse(raw) : [];
}

function propertyStorageStats_() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  const stats = {keys:0, bytes:0, contact:0, day:0, order:0, other:0};
  Object.keys(all).forEach(function(key) {
    stats.keys += 1;
    stats.bytes += String(key).length + String(all[key] || '').length;
    if (key.indexOf('CONTACT_') === 0) stats.contact += 1;
    else if (key.indexOf('DAY_') === 0) stats.day += 1;
    else if (key.indexOf('ORDER_ENTRIES_') === 0) stats.order += 1;
    else stats.other += 1;
  });
  return stats;
}

function dateKeyAgeDays_(dateKey) {
  const match = String(dateKey || '').match(/(\d{4}-\d{2}-\d{2})/);
  if (!match) return 0;
  const then = new Date(match[1] + 'T00:00:00+08:00').getTime();
  const now = new Date(Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd') + 'T00:00:00+08:00').getTime();
  return Math.floor((now - then) / 86400000);
}

function pruneScriptStorage_() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  let deleted = 0;
  let compacted = 0;
  Object.keys(all).forEach(function(key) {
    if (key.indexOf('CONTACT_') === 0) {
      props.deleteProperty(key);
      deleted += 1;
      return;
    }
    if (key.indexOf('ORDER_ENTRIES_') === 0) {
      try {
        const entries = JSON.parse(all[key] || '[]')
          .map(compactOrderRecord_)
          .slice(0, MAX_ORDER_ENTRIES_AFTER_QUOTA);
        props.setProperty(key, JSON.stringify(entries));
        compacted += 1;
      } catch (err) {}
      return;
    }
    if (key.indexOf('DAY_') === 0) {
      try {
        const dateMatch = key.match(/(\d{4}-\d{2}-\d{2})$/);
        if (dateMatch && dateKeyAgeDays_(dateMatch[1]) > MAX_DAY_CACHE_AGE_DAYS) {
          props.deleteProperty(key);
          deleted += 1;
          return;
        }
        const day = JSON.parse(all[key] || '{}');
        props.setProperty(key, JSON.stringify(compactDayRecord_(day, true)));
        compacted += 1;
      } catch (err) {}
    }
  });
  const after = propertyStorageStats_();
  after.deleted = deleted;
  after.compacted = compacted;
  return after;
}

function compactOrderRecord_(record) {
  const order = record.order || {};
  const compactOrder = {
    'Order Type': value_(order, 'Order Type') || '',
    'D · Sales Person': value_(order, 'D · Sales Person') || 'Joey',
    'E · NO': value_(order, 'E · NO') || record.no || '',
    'F · Date': value_(order, 'F · Date') || record.date || '',
    'G · Platform Name': value_(order, 'G · Platform Name') || record.name || '',
    'H · Channel / Chanel': value_(order, 'H · Channel / Chanel') || record.channel || '',
    'M · Collagen Drinks BTL': value_(order, 'M · Collagen Drinks BTL') || '',
    'M · Payment Method': value_(order, 'M · Payment Method') || record.payment || '',
    'N · Variant': value_(order, 'N · Variant') || record.product || '',
    'O · Remark': value_(order, 'O · Remark') || '',
    'P · Name': value_(order, 'P · Name') || record.name || '',
    'Q · Phone': value_(order, 'Q · Phone') || record.phone || '',
    'R · Address': value_(order, 'R · Address') || record.address || '',
    'S · Total/RM': value_(order, 'S · Total/RM') || record.total || '',
    'AK · Receipt Link': value_(order, 'AK · Receipt Link') || record.receipt || ''
  };
  return {
    id: String(record.id || ''),
    source: 'dashboard',
    sheet: String(record.sheet || ''),
    row: record.row || '',
    no: record.no || compactOrder['E · NO'],
    date: record.date || compactOrder['F · Date'],
    dateKey: record.dateKey || orderDateKey_(record.date || compactOrder['F · Date']),
    name: String(record.name || compactOrder['P · Name'] || ''),
    phone: String(record.phone || compactOrder['Q · Phone'] || ''),
    product: String(record.product || compactOrder['N · Variant'] || compactOrder['O · Remark'] || ''),
    address: String(record.address || compactOrder['R · Address'] || ''),
    total: record.total || compactOrder['S · Total/RM'],
    payment: String(record.payment || compactOrder['M · Payment Method'] || ''),
    page: String(record.page || ''),
    channel: String(record.channel || compactOrder['H · Channel / Chanel'] || ''),
    receipt: String(record.receipt || compactOrder['AK · Receipt Link'] || ''),
    order: compactOrder
  };
}

function saveOrderEntriesStore_(dateKey, entries) {
  const compactEntries = (entries || []).map(compactOrderRecord_).slice(0, MAX_ORDER_ENTRIES_PER_DAY);
  try {
    PropertiesService.getScriptProperties().setProperty(orderEntriesKey_(dateKey), JSON.stringify(compactEntries));
  } catch (err) {
    if (String(err && err.message || err).indexOf('property storage quota') < 0) throw err;
    pruneScriptStorage_();
    PropertiesService.getScriptProperties().setProperty(orderEntriesKey_(dateKey), JSON.stringify(compactEntries.slice(0, MAX_ORDER_ENTRIES_AFTER_QUOTA)));
  }
}

function upsertOrderRecord_(record) {
  const dateKey = record.dateKey || orderDateKey_(record.date);
  record.source = 'dashboard';
  const stableKey = orderRecordStableKey_(record);
  const entries = readOrderEntriesStore_(dateKey).filter(function(item) {
    const itemStableKey = orderRecordStableKey_(item);
    const sameStable = stableKey && itemStableKey === stableKey;
    const sameIdFallback = !stableKey && String(record.id || '') && String(item.id || '') === String(record.id || '');
    return !(sameStable || sameIdFallback);
  });
  entries.unshift(record);
  saveOrderEntriesStore_(dateKey, entries.slice(0, MAX_ORDER_ENTRIES_PER_DAY));
}

function orderRecordSignature_(record) {
  const order = record.order || {};
  const dateKey = String(record.dateKey || orderDateKey_(record.date || value_(order, 'F · Date')) || '').trim();
  const name = String(record.name || value_(order, 'P · Name') || '').trim().toLowerCase();
  const phone = String(record.phone || value_(order, 'Q · Phone') || '').replace(/\D/g, '');
  const total = String(record.total || value_(order, 'S · Total/RM') || '').replace(/[^0-9.]/g, '');
  const product = String(record.product || value_(order, 'N · Variant') || value_(order, 'O · Remark') || '').trim().toLowerCase();
  return [dateKey, name, phone, total, product].join('|');
}

function orderRecordPhoneKey_(record) {
  const order = record.order || {};
  const dateKey = String(record.dateKey || orderDateKey_(record.date || value_(order, 'F · Date')) || '').trim();
  const phone = String(record.phone || value_(order, 'Q · Phone') || '').replace(/\D/g, '');
  return dateKey && phone ? dateKey + '|' + phone : '';
}

function orderRecordStableKey_(record) {
  const order = record.order || {};
  const phoneKey = orderRecordPhoneKey_(record);
  const total = String(record.total || value_(order, 'S · Total/RM') || '').replace(/[^0-9.]/g, '');
  const product = String(record.product || value_(order, 'N · Variant') || value_(order, 'O · Remark') || '').trim().toLowerCase();
  if (phoneKey) return ['phone', phoneKey, total, product].join('|');
  const signature = orderRecordSignature_(record);
  if (signature !== '||||') return 'sig|' + signature;
  const id = String(record.id || '').trim();
  return id ? 'id|' + id : '';
}

function removeOrderRecord_(dateKey, record) {
  if (!dateKey) return;
  const stableKey = orderRecordStableKey_(record);
  const phoneKey = orderRecordPhoneKey_(record);
  const entries = readOrderEntriesStore_(dateKey).filter(function(item) {
    const itemStableKey = orderRecordStableKey_(item);
    const itemPhoneKey = orderRecordPhoneKey_(item);
    const sameStable = stableKey && itemStableKey === stableKey;
    const samePhone = !stableKey && phoneKey && itemPhoneKey === phoneKey;
    const sameIdFallback = !stableKey && !phoneKey && String(record.id || '') && String(item.id || '') === String(record.id || '');
    return !(sameStable || samePhone || sameIdFallback);
  });
  saveOrderEntriesStore_(dateKey, entries);
}

function orderRecordRowStillFilled_(record) {
  const sheetName = String(record.sheet || '').trim();
  const row = Number(record.row || 0);
  if (!sheetName || !Number.isFinite(row) || row < 2) return true;
  try {
    const spreadsheet = SpreadsheetApp.openById(ORDER_SHEET_ID);
    const sheet = spreadsheet.getSheetByName(sheetName);
    if (!sheet) return false;
    const layout = orderLayoutForSheet_(sheet);
    const values = sheet.getRange(row, 4, 1, layout.width).getValues()[0];
    const receipt = sheet.getRange(row, layout.receiptColumn).getValue();
    return values.some(function(cell) {
      return String(cell || '').trim() !== '';
    }) || String(receipt || '').trim() !== '';
  } catch (err) {
    return true;
  }
}

function dashboardOrderRowLikelyMatches_(sheet, row, rowValues, receipt, dateKey, storedEntries) {
  const record = orderRecordFromRowValues_(sheet, row, rowValues, receipt, sheet.getName() + '-' + row);
  record.dateKey = dateKey;
  const signature = orderRecordSignature_(record);
  const name = String(record.name || '').trim().toLowerCase();
  const phone = String(record.phone || '').replace(/\D/g, '');
  const total = String(record.total || '').replace(/[^0-9.]/g, '');
  const matchedStoredOrder = (storedEntries || []).some(function(item) {
    const itemSignature = orderRecordSignature_(item);
    const itemName = String(item.name || value_(item.order || {}, 'P · Name') || '').trim().toLowerCase();
    const itemPhone = String(item.phone || value_(item.order || {}, 'Q · Phone') || '').replace(/\D/g, '');
    const itemTotal = String(item.total || value_(item.order || {}, 'S · Total/RM') || '').replace(/[^0-9.]/g, '');
    if (signature !== '||||' && itemSignature === signature) return true;
    if (phone && itemPhone && phone === itemPhone && total && itemTotal === total) return true;
    return name && itemName && name === itemName && total && itemTotal === total;
  });
  if (matchedStoredOrder) return true;
  const salesPerson = String(rowValues[0] || '').trim().toLowerCase();
  return salesPerson === 'joey' && name && total;
}

function orderRecordsFromSheetDate_(dateValue, storedEntries) {
  const dateKey = orderDateKey_(dateValue);
  const spreadsheet = SpreadsheetApp.openById(ORDER_SHEET_ID);
  const sheets = [
    orderSheetForDate_(spreadsheet, dateKey),
    collagenDrinkSheetForDate_(spreadsheet, dateKey)
  ].filter(Boolean);
  const records = [];
  sheets.forEach(function(sheet) {
    const layout = orderLayoutForSheet_(sheet);
    const last = Math.max(2, sheet.getLastRow());
    if (last < 2) return;
    const values = sheet.getRange(2, 4, last - 1, layout.width).getValues();
    const receipts = sheet.getRange(2, layout.receiptColumn, last - 1, 1).getValues();
    values.forEach(function(rowValues, index) {
      const row = index + 2;
      const receipt = receipts[index][0];
      const hasOrderData = rowValues.some(function(cell) {
        return String(cell || '').trim() !== '';
      }) || String(receipt || '').trim() !== '';
      if (!hasOrderData || orderDateKey_(rowValues[2]) !== dateKey) return;
      if (!dashboardOrderRowLikelyMatches_(sheet, row, rowValues, receipt, dateKey, storedEntries)) return;
      const record = orderRecordFromRowValues_(sheet, row, rowValues, receipt, sheet.getName() + '-' + row);
      record.source = 'dashboard';
      records.push(record);
    });
  });
  return records;
}

function mergeOrderRecords_(storedEntries, sheetEntries) {
  const seen = {};
  const merged = [];
  function keyFor(item) {
    const stableKey = orderRecordStableKey_(item);
    if (stableKey) return stableKey;
    if (String(item.id || '').trim()) return 'id:' + String(item.id).trim();
    return 'sig:' + orderRecordSignature_(item);
  }
  (storedEntries || []).forEach(function(item) {
    const key = keyFor(item);
    if (seen[key]) return;
    seen[key] = true;
    merged.push(item);
  });
  (sheetEntries || []).forEach(function(item) {
    const key = keyFor(item);
    if (seen[key]) return;
    seen[key] = true;
    merged.push(item);
  });
  merged.sort(function(a, b) {
    const rowA = Number(a.row || 0);
    const rowB = Number(b.row || 0);
    if (rowA && rowB && rowA !== rowB) return rowB - rowA;
    return String(b.id || '').localeCompare(String(a.id || ''));
  });
  return merged;
}

function styleSgdRemark_(range) {
  const text = String(range.getValue() || '');
  if (!/SGD\s*\d/i.test(text)) return;
  const builder = SpreadsheetApp.newRichTextValue().setText(text);
  const red = SpreadsheetApp.newTextStyle().setForegroundColor('#d93025').build();
  const regex = /SGD\s*\d+(?:\.\d{1,2})?/gi;
  let match;
  while ((match = regex.exec(text)) !== null) {
    builder.setTextStyle(match.index, match.index + match[0].length, red);
  }
  range.setRichTextValue(builder.build());
}

function orderRecordFromRow_(sheet, row, id) {
  const layout = orderLayoutForSheet_(sheet);
  const values = sheet.getRange(row, 4, 1, layout.width).getValues()[0];
  const receipt = sheet.getRange(row, layout.receiptColumn).getValue();
  return orderRecordFromRowValues_(sheet, row, values, receipt, id);
}

function orderRecordFromRowValues_(sheet, row, values, receipt, id) {
  const isCollagen = orderLayoutForSheet_(sheet).kind === 'collagen';
  const date = normalizeOrderDate_(values[2]);
  const nameIndex = isCollagen ? 13 : 12;
  const phoneIndex = isCollagen ? 14 : 13;
  const addressIndex = isCollagen ? 15 : 14;
  const totalIndex = isCollagen ? 16 : 15;
  const paymentIndex = isCollagen ? 10 : 9;
  const variantIndex = isCollagen ? 11 : 10;
  const remarkIndex = isCollagen ? 12 : 11;
  const product = isCollagen
    ? String(values[variantIndex] || values[remarkIndex] || 'COLLAGEN DRINKS')
    : String(values[variantIndex] || values[remarkIndex] || '');
  return {
    id: String(id || sheet.getName() + '-' + row),
    source: 'dashboard',
    sheet: sheet.getName(),
    row: row,
    no: values[1],
    date: date,
    dateKey: orderDateKey_(date),
    name: String(values[nameIndex] || values[3] || ''),
    phone: String(values[phoneIndex] || ''),
    product: product,
    address: String(values[addressIndex] || ''),
    total: values[totalIndex],
    payment: String(values[paymentIndex] || ''),
    page: '',
    channel: String(values[4] || ''),
    receipt: String(receipt || ''),
    order: {
      'Order Type': isCollagen ? 'COLLAGEN_DRINKS' : '',
      'D · Sales Person': values[0],
      'E · NO': values[1],
      'F · Date': date,
      'G · Platform Name': values[3],
      'H · Channel / Chanel': values[4],
      'I · Classic BTL': isCollagen ? '-' : values[5],
      'J · Knee BTL': isCollagen ? '-' : values[6],
      'K · Ginseng BTL': isCollagen ? '-' : values[7],
      'L · Floral BTL': isCollagen ? '-' : values[8],
      'M · Collagen Drinks BTL': isCollagen ? values[9] : '',
      'M · Payment Method': values[paymentIndex],
      'N · Variant': values[variantIndex],
      'O · Remark': values[remarkIndex],
      'P · Name': values[nameIndex],
      'Q · Phone': values[phoneIndex],
      'R · Address': values[addressIndex],
      'S · Total/RM': values[totalIndex],
      'AK · Receipt Link': receipt
    }
  };
}

function findOrderRowByDatePhone_(sheet, dateKey, record) {
  const phoneKey = orderRecordPhoneKey_(record);
  if (!phoneKey) return 0;
  const targetPhone = phoneKey.split('|')[1];
  const targetTotal = String(record.total || value_(record.order || {}, 'S · Total/RM') || '').replace(/[^0-9.]/g, '');
  const targetProduct = String(record.product || value_(record.order || {}, 'N · Variant') || value_(record.order || {}, 'O · Remark') || '').trim().toLowerCase();
  const last = Math.max(2, sheet.getLastRow());
  if (last < 2) return 0;
  const layout = orderLayoutForSheet_(sheet);
  const values = sheet.getRange(2, 4, last - 1, layout.width).getValues();
  const candidates = [];
  values.forEach(function(rowValues, index) {
    const rowRecord = orderRecordFromRowValues_(sheet, index + 2, rowValues, '', sheet.getName() + '-' + (index + 2));
    if (rowRecord.dateKey !== dateKey) return;
    const rowPhone = String(rowRecord.phone || '').replace(/\D/g, '');
    if (!rowPhone || rowPhone !== targetPhone) return;
    const rowTotal = String(rowRecord.total || '').replace(/[^0-9.]/g, '');
    const rowProduct = String(rowRecord.product || '').trim().toLowerCase();
    let score = 1;
    if (targetTotal && rowTotal === targetTotal) score += 2;
    if (targetProduct && rowProduct === targetProduct) score += 1;
    candidates.push({row:index + 2, score:score});
  });
  candidates.sort(function(a, b) {
    if (b.score !== a.score) return b.score - a.score;
    return b.row - a.row;
  });
  return candidates[0] ? candidates[0].row : 0;
}

function resolveOrderRow_(sheet, dateKey, body) {
  const row = Number(body.row || 0);
  const lookup = {
    dateKey: dateKey,
    id: body.id,
    name: body.oldName || body.name,
    phone: body.oldPhone || body.phone || value_(body.order || {}, 'Q · Phone'),
    total: body.oldTotal || body.total || value_(body.order || {}, 'S · Total/RM'),
    product: body.oldProduct || body.product || value_(body.order || {}, 'N · Variant') || value_(body.order || {}, 'O · Remark'),
    order: body.oldOrder || body.order || {}
  };
  if (row && Number.isFinite(row) && row >= 2) {
    try {
      const layout = orderLayoutForSheet_(sheet);
      const values = sheet.getRange(row, 4, 1, layout.width).getValues()[0];
      const rowRecord = orderRecordFromRowValues_(sheet, row, values, sheet.getRange(row, layout.receiptColumn).getValue(), body.id);
      if (orderRecordPhoneKey_(rowRecord) && orderRecordPhoneKey_(rowRecord) === orderRecordPhoneKey_(lookup)) return row;
    } catch (err) {}
  }
  return findOrderRowByDatePhone_(sheet, dateKey, lookup) || row;
}

function previousOrderLookup_(body, row) {
  return {
    id: body.id,
    sheet: body.sheet,
    row: row || body.row,
    dateKey: body.oldDateKey || body.dateKey,
    name: body.oldName || body.name,
    phone: body.oldPhone || body.phone || value_(body.oldOrder || {}, 'Q · Phone') || value_(body.order || {}, 'Q · Phone'),
    total: body.oldTotal || body.total || value_(body.oldOrder || {}, 'S · Total/RM') || value_(body.order || {}, 'S · Total/RM'),
    product: body.oldProduct || body.product || value_(body.oldOrder || {}, 'N · Variant') || value_(body.oldOrder || {}, 'O · Remark') || value_(body.order || {}, 'N · Variant') || value_(body.order || {}, 'O · Remark'),
    order: body.oldOrder || body.order || {}
  };
}

function getOrderEntries_(dateValue) {
  const dateKey = orderDateKey_(dateValue);
  const storedEntries = readOrderEntriesStore_(dateKey).filter(function(item) {
    return String(item.source || '') === 'dashboard';
  });
  return {ok:true, date:dateKey, entries:storedEntries};
}

function restoreOrderEntriesFromSheet_(dateValue) {
  const dateKey = orderDateKey_(dateValue);
  const sheetEntries = orderRecordsFromSheetDate_(dateKey, []);
  const records = sheetEntries.map(function(record) {
    record.source = 'dashboard';
    return record;
  });
  saveOrderEntriesStore_(dateKey, records);
  return {ok:true, date:dateKey, restored:records.length, entries:readOrderEntriesStore_(dateKey)};
}

function lastFilledOrderRow_(sheet) {
  const last = Math.max(2, sheet.getLastRow());
  if (last < 2) return 1;
  const layout = orderLayoutForSheet_(sheet);
  const values = sheet.getRange(2, 4, last - 1, layout.width).getValues();
  for (let index = values.length - 1; index >= 0; index--) {
    if (values[index].some(cell => String(cell || '').trim() !== '')) {
      return index + 2;
    }
  }
  return 1;
}

function lastOrderDate_(sheet, lastDataRow) {
  if (lastDataRow < 2) return '';
  return normalizeOrderDate_(sheet.getRange(lastDataRow, 6).getValue()); // F
}

function nextOrderRow_(sheet, orderDate) {
  const lastDataRow = lastFilledOrderRow_(sheet);
  if (lastDataRow < 2) return 2;
  const previousDate = lastOrderDate_(sheet, lastDataRow);
  const nextDate = normalizeOrderDate_(orderDate);
  return previousDate && nextDate && previousDate !== nextDate
    ? lastDataRow + 3
    : lastDataRow + 1;
}

function nextOrderNo_(sheet) {
  const last = Math.max(2, sheet.getLastRow());
  if (last < 2) return 1;
  const values = sheet.getRange(2, 5, last - 1, 1).getValues(); // E
  let max = 0;
  values.forEach(function(row) {
    const number = Number(row[0]);
    if (Number.isFinite(number) && number > max) max = number;
  });
  return max + 1;
}

function compareDateKey_(a, b) {
  const left = orderDateKey_(a);
  const right = orderDateKey_(b);
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function ensureRows_(sheet, targetRow) {
  if (targetRow <= sheet.getMaxRows()) return;
  sheet.insertRowsAfter(sheet.getMaxRows(), targetRow - sheet.getMaxRows());
}

function orderRowHasContent_(sheet, row) {
  if (row < 2 || row > sheet.getMaxRows()) return false;
  const layout = orderLayoutForSheet_(sheet);
  const values = sheet.getRange(row, 4, 1, layout.width).getValues()[0];
  values.push(sheet.getRange(row, layout.receiptColumn).getValue());
  return values.some(function(cell) { return String(cell || '').trim() !== ''; });
}

function orderRowHasDropdowns_(sheet, row, lastColumn) {
  if (row < 2 || row > sheet.getMaxRows()) return false;
  return rowHasDataValidation_(sheet.getRange(row, 1, 1, lastColumn).getDataValidations());
}

function findEmptyOrderDropdownRow_(sheet, startRow) {
  const lastColumn = Math.max(37, sheet.getLastColumn());
  const maxRow = sheet.getMaxRows();
  for (let row = Math.max(2, startRow); row <= maxRow; row++) {
    if (!orderRowHasContent_(sheet, row) && orderRowHasDropdowns_(sheet, row, lastColumn)) return row;
  }
  return 0;
}

function reserveOrderRow_(sheet, orderDate) {
  const nextRow = nextOrderRow_(sheet, orderDate);
  ensureRows_(sheet, nextRow);
  const templateRow = findEmptyOrderDropdownRow_(sheet, nextRow);
  if (!templateRow) throw new Error('order_sheet_dropdown_template_row_missing_' + sheet.getName());
  return {row: templateRow, shifted: false, usesTemplateRow: true};
}

function rowHasDataValidation_(validations) {
  return (validations && validations[0] || []).some(function(rule) { return !!rule; });
}

function findOrderValidationSourceRow_(sheet, targetRow, lastColumn) {
  const maxRow = Math.max(2, sheet.getLastRow());
  for (let row = 2; row <= maxRow; row++) {
    if (row === targetRow) continue;
    if (rowHasDataValidation_(sheet.getRange(row, 1, 1, lastColumn).getDataValidations())) return row;
  }
  for (let row = targetRow - 1; row >= 2; row--) {
    if (rowHasDataValidation_(sheet.getRange(row, 1, 1, lastColumn).getDataValidations())) return row;
  }
  for (let row = targetRow + 1; row <= maxRow; row++) {
    if (rowHasDataValidation_(sheet.getRange(row, 1, 1, lastColumn).getDataValidations())) return row;
  }
  return 0;
}

function dropdownOptionsForCell_(range) {
  const rule = range.getDataValidation();
  if (!rule) return null;
  const type = rule.getCriteriaType();
  const criteria = rule.getCriteriaValues();
  if (type === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) {
    return (criteria[0] || []).map(function(item) { return String(item || '').trim(); }).filter(Boolean);
  }
  if (type === SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE && criteria[0] && typeof criteria[0].getValues === 'function') {
    return criteria[0].getValues().flat().map(function(item) { return String(item || '').trim(); }).filter(Boolean);
  }
  return null;
}

function dropdownValueOrBlank_(sheet, row, column, value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const options = dropdownOptionsForCell_(sheet.getRange(row, column));
  if (!options) return text;
  const matched = options.find(function(item) { return item.toLowerCase() === text.toLowerCase(); });
  return matched || '';
}

function copyOrderRowTemplate_(sheet, row, columnCount) {
  const lastColumn = Math.max(37, columnCount || sheet.getLastColumn());
  const target = sheet.getRange(row, 1, 1, lastColumn);
  const sourceRow = findOrderValidationSourceRow_(sheet, row, lastColumn);
  if (!sourceRow) return false;
  const source = sheet.getRange(sourceRow, 1, 1, lastColumn);
  try {
    source.copyTo(target);
    target.clearContent();
    return true;
  } catch (copyError) {
    return false;
  }
}

function ensureOrderRowDropdowns_(sheet, row, order, options) {
  const lastColumn = Math.max(37, sheet.getLastColumn());
  const target = sheet.getRange(row, 1, 1, lastColumn);
  const sourceRow = findOrderValidationSourceRow_(sheet, row, lastColumn);
  if (sourceRow) {
    if (options && options.copyTemplate && copyOrderRowTemplate_(sheet, row, lastColumn)) return;
    const current = target.getDataValidations();
    const source = sheet.getRange(sourceRow, 1, 1, lastColumn).getDataValidations();
    for (let index = 0; index < lastColumn; index++) {
      if (!current[0][index] && source[0][index]) current[0][index] = source[0][index];
    }
    target.setDataValidations(current);
  }
}

function rowDSFromOrder_(order, orderNo, sheet, row) {
  const dropdownValue = function(column, value) {
    return sheet && row ? dropdownValueOrBlank_(sheet, row, column, value) : String(value || '').trim();
  };
  const variantValue = dropdownValue(14, value_(order, 'N · Variant'));
  const rawChannel = String(value_(order, 'H · Channel / Chanel') || '').trim();
  const channelAliases = {
    'gs 647': ['GS Whatsapp Ads 647', 'GS 647'],
    'gs whatsapp ads 647': ['GS Whatsapp Ads 647', 'GS 647'],
    'main front': ['Whatsapp Ads 324', 'Main Front 324', 'Main Front'],
    'main front 324': ['Whatsapp Ads 324', 'Main Front 324'],
    'main 968 mc': ['Whatsapp Ads 968', 'Main 968 MC'],
    'sg 715 mc': ['Whatsapp Ads 715', 'SG 715 MC'],
    'main live': ['Meta Live', 'Main LIVE']
  };
  const options = sheet && row ? dropdownOptionsForCell_(sheet.getRange(row, 8)) : null;
  const candidates = channelAliases[rawChannel.toLowerCase()] || [rawChannel];
  const channelValue = options ? (candidates.map(function(candidate) {
    return options.find(function(option) { return option.toLowerCase() === candidate.toLowerCase(); });
  }).find(Boolean) || rawChannel) : candidates[0];
  if (isCollagenDrinkSheet_(sheet)) {
    return [
      dropdownValue(4, value_(order, 'D · Sales Person') || 'Joey'),
      orderNo,
      value_(order, 'F · Date'),
      dropdownValue(7, value_(order, 'G · Platform Name')),
      channelValue,
      '-', '-', '-', '-',
      value_(order, 'M · Collagen Drinks BTL') || '',
      dropdownValue(14, value_(order, 'M · Payment Method')),
      dropdownValue(15, value_(order, 'N · Variant')),
      value_(order, 'O · Remark'),
      value_(order, 'P · Name'),
      value_(order, 'Q · Phone'),
      value_(order, 'R · Address'),
      value_(order, 'S · Total/RM')
    ];
  }
  return [
    dropdownValue(4, value_(order, 'D · Sales Person') || 'Joey'),
    orderNo,
    value_(order, 'F · Date'),
    dropdownValue(7, value_(order, 'G · Platform Name')),
    channelValue,
    value_(order, 'I · Classic BTL'),
    value_(order, 'J · Knee BTL'),
    value_(order, 'K · Ginseng BTL'),
    value_(order, 'L · Floral BTL'),
    dropdownValue(13, value_(order, 'M · Payment Method')),
    variantValue,
    value_(order, 'O · Remark'),
    value_(order, 'P · Name'),
    value_(order, 'Q · Phone'),
    value_(order, 'R · Address'),
    value_(order, 'S · Total/RM')
  ];
}

function reseatStoredOrderRows_(sheetName, startRow, delta) {
  const change = Number(delta || 1);
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  Object.keys(all).forEach(function(key) {
    if (key.indexOf('ORDER_ENTRIES_') !== 0) return;
    const entries = JSON.parse(all[key] || '[]');
    let changed = false;
    entries.forEach(function(item) {
      if (String(item.sheet || '') === String(sheetName) && Number(item.row || 0) >= startRow) {
        item.row = Number(item.row) + change;
        changed = true;
      }
    });
    if (changed) props.setProperty(key, JSON.stringify(entries));
  });
}

function writeOrderRow_(sheet, row, order, orderNo, options) {
  ensureOrderRowDropdowns_(sheet, row, order, options || {});
  const rowDS = rowDSFromOrder_(order, orderNo, sheet, row);
  sheet.getRange(row, 4, 1, rowDS.length).setValues([rowDS]);
  const layout = orderLayoutForSheet_(sheet);
  sheet.getRange(row, layout.receiptColumn).setValue(value_(order, 'AK · Receipt Link'));
  styleSgdRemark_(sheet.getRange(row, isCollagenDrinkSheet_(sheet) ? 16 : 15));
  return rowDS;
}

function nextOrderNoBefore_(sheet, nextRow) {
  if (nextRow <= 2) return 1;
  const values = sheet.getRange(2, 5, nextRow - 2, 1).getValues(); // E
  for (let index = values.length - 1; index >= 0; index--) {
    const number = Number(values[index][0]);
    if (Number.isFinite(number) && number > 0) return number + 1;
  }
  return 1;
}

function appendOrderEntry_(body) {
  const order = body.order || {};
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const spreadsheet = SpreadsheetApp.openById(ORDER_SHEET_ID);
    const sheet = orderSheetFor_(spreadsheet, order);
    const reservation = reserveOrderRow_(sheet, value_(order, 'F · Date'));
    const nextRow = reservation.row;
    if (reservation.shifted) reseatStoredOrderRows_(sheet.getName(), nextRow, reservation.delta);
    const orderNo = nextOrderNo_(sheet);
    writeOrderRow_(sheet, nextRow, order, orderNo);
    SpreadsheetApp.flush();
    const id = String(new Date().getTime()) + '-' + nextRow;
    const record = orderRecordFromRow_(sheet, nextRow, id);
    record.page = String(body.page || '');
    record.source = 'dashboard';
    record.order = order;
    try {
      upsertOrderRecord_(record);
    } catch (recordError) {
      record.recordWarning = String(recordError && recordError.message || recordError || 'order_record_save_failed');
    }
    return {
      ok: true,
      entry: record
    };
  } finally {
    lock.releaseLock();
  }
}

function appendOrderEntries_(body) {
  const list = Array.isArray(body.entries) ? body.entries : (Array.isArray(body.orders) ? body.orders : []);
  if (!list.length) return appendOrderEntry_(body);
  const entries = [];
  const errors = [];
  list.forEach(function(item) {
    const payload = {
      page: item.page || body.page || '',
      raw: item.raw || '',
      order: item.order || item
    };
    try {
      const result = appendOrderEntry_(payload);
      entries.push(result.entry || result);
    } catch (error) {
      errors.push({
        name: value_(payload.order || {}, 'P · Name'),
        phone: value_(payload.order || {}, 'Q · Phone'),
        error: String(error && error.message || error || 'order_entry_failed')
      });
    }
  });
  return {ok: errors.length === 0 || entries.length > 0, entries:entries, entry:entries[0] || null, errors: errors};
}

function updateOrderEntryDate_(body) {
  const newDate = normalizeOrderDate_(body.newDate || body.date);
  if (!newDate) throw new Error('new_date_required');
  const oldDateKey = body.oldDateKey || orderDateKey_(body.oldDate || body.dateKey || newDate);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const spreadsheet = SpreadsheetApp.openById(ORDER_SHEET_ID);
    const oldSheet = orderSheetByNameOrDate_(spreadsheet, body.sheet, oldDateKey);
    if (!oldSheet) throw new Error('old_order_sheet_not_found');
    const oldRow = resolveOrderRow_(oldSheet, oldDateKey, body);
    if (!Number.isFinite(oldRow) || oldRow < 2) throw new Error('order_row_not_found_for_date_phone');
    const isCollagen = isCollagenDrinkSheet_(oldSheet);
    const newSheet = isCollagen
      ? collagenDrinkSheetForDate_(spreadsheet, newDate)
      : orderSheetForDate_(spreadsheet, newDate);
    if (!newSheet) throw new Error('new_order_sheet_not_found');

    let record;
    if (newSheet.getName() === oldSheet.getName()) {
      oldSheet.getRange(oldRow, 6).setValue(newDate); // F
      record = orderRecordFromRow_(oldSheet, oldRow, body.id);
    } else {
      const oldRecord = orderRecordFromRow_(oldSheet, oldRow, body.id);
      const movedOrder = {...oldRecord.order, 'Order Type': isCollagen ? 'COLLAGEN_DRINKS' : '', 'F · Date': newDate};
      clearOrderRow_(oldSheet, oldRow);
      const reservation = reserveOrderRow_(newSheet, newDate);
      const nextRow = reservation.row;
      if (reservation.shifted) reseatStoredOrderRows_(newSheet.getName(), nextRow, reservation.delta);
      writeOrderRow_(newSheet, nextRow, movedOrder, oldRecord.no || nextOrderNo_(newSheet));
      record = orderRecordFromRow_(newSheet, nextRow, body.id || (newSheet.getName() + '-' + nextRow));
    }
    removeOrderRecord_(oldDateKey, previousOrderLookup_(body, oldRow));
    upsertOrderRecord_(record);
    SpreadsheetApp.flush();
    return {ok:true, entry:record};
  } finally {
    lock.releaseLock();
  }
}

function updateOrderEntry_(body) {
  const order = body.order || {};
  const newDate = normalizeOrderDate_(value_(order, 'F · Date') || body.newDate || body.date);
  if (!newDate) throw new Error('order_date_required');
  const oldDateKey = body.oldDateKey || orderDateKey_(body.oldDate || body.dateKey || newDate);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const spreadsheet = SpreadsheetApp.openById(ORDER_SHEET_ID);
    const oldSheet = orderSheetByNameOrDate_(spreadsheet, body.sheet, oldDateKey);
    if (!oldSheet) throw new Error('old_order_sheet_not_found');
    const oldRow = resolveOrderRow_(oldSheet, oldDateKey, body);
    if (!Number.isFinite(oldRow) || oldRow < 2) throw new Error('order_row_not_found_for_date_phone');
    const newSheet = orderSheetFor_(spreadsheet, order);
    const existingNo = oldSheet.getRange(oldRow, 5).getValue() || value_(order, 'E · NO') || nextOrderNo_(newSheet);
    let row = oldRow;
    let targetSheet = oldSheet;

    if (newSheet.getName() === oldSheet.getName() && orderDateKey_(newDate) === oldDateKey) {
      writeOrderRow_(oldSheet, oldRow, order, existingNo);
    } else {
      clearOrderRow_(oldSheet, oldRow);
      targetSheet = newSheet;
      const reservation = reserveOrderRow_(newSheet, newDate);
      row = reservation.row;
      if (reservation.shifted) reseatStoredOrderRows_(newSheet.getName(), row, reservation.delta);
      writeOrderRow_(newSheet, row, order, existingNo);
    }

    removeOrderRecord_(oldDateKey, previousOrderLookup_(body, oldRow));
    const record = orderRecordFromRow_(targetSheet, row, body.id || (targetSheet.getName() + '-' + row));
    record.page = String(body.page || '');
    record.source = 'dashboard';
    record.order = order;
    upsertOrderRecord_(record);
    SpreadsheetApp.flush();
    return {ok:true, entry:record};
  } finally {
    lock.releaseLock();
  }
}

function deleteOrderEntry_(body) {
  const oldDateKey = body.oldDateKey || orderDateKey_(body.oldDate || body.dateKey || body.date);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const spreadsheet = SpreadsheetApp.openById(ORDER_SHEET_ID);
    const sheet = orderSheetByNameOrDate_(spreadsheet, body.sheet, oldDateKey);
    if (!sheet) throw new Error('order_sheet_not_found');
    const row = resolveOrderRow_(sheet, oldDateKey, body);
    if (!Number.isFinite(row) || row < 2) throw new Error('order_row_not_found_for_date_phone');
    clearOrderRow_(sheet, row);
    removeOrderRecord_(oldDateKey, previousOrderLookup_(body, row));
    SpreadsheetApp.flush();
    return {ok:true, action:'delete', sheet:sheet.getName(), row:row};
  } finally {
    lock.releaseLock();
  }
}

function normalizeBroadcastDate_(value) {
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, TZ, 'dd/MM/yyyy');
  }
  const raw = String(value || '').trim();
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return iso[3] + '/' + iso[2] + '/' + iso[1];
  const slash = raw.match(/^(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?$/);
  if (slash) {
    const year = slash[3] ? (slash[3].length === 2 ? '20' + slash[3] : slash[3]) : Utilities.formatDate(new Date(), TZ, 'yyyy');
    return slash[1].padStart(2, '0') + '/' + slash[2].padStart(2, '0') + '/' + year;
  }
  return raw;
}

function broadcastNumber_(value) {
  if (typeof value === 'number') return value;
  const raw = String(value || '').replace(/,/g, '');
  const match = raw.match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : 0;
}

function lastBroadcastRow_(sheet) {
  const last = Math.max(2, sheet.getLastRow());
  if (last < 2) return 1;
  const values = sheet.getRange(2, 1, last - 1, 9).getValues(); // A:I
  for (let index = values.length - 1; index >= 0; index--) {
    if (values[index].some(cell => String(cell || '').trim() !== '')) return index + 2;
  }
  return 1;
}

function broadcastDateKey_(value) {
  const raw = normalizeBroadcastDate_(value);
  const slash = String(raw || '').match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
  if (!slash) return '';
  const year = slash[3].length === 2 ? '20' + slash[3] : slash[3];
  return year + '-' + slash[2].padStart(2, '0') + '-' + slash[1].padStart(2, '0');
}

function nextBroadcastRowForDate_(sheet, planDate) {
  const lastDataRow = lastBroadcastRow_(sheet);
  const targetKey = broadcastDateKey_(planDate);
  if (!targetKey || lastDataRow < 2) return {row: 2, inserted: false};

  const values = sheet.getRange(2, 1, lastDataRow - 1, 9).getValues(); // A:I
  for (let index = 0; index < values.length; index++) {
    const row = values[index];
    const hasData = row.some(cell => String(cell || '').trim() !== '');
    if (!hasData) return {row: index + 2, inserted: false};
    const rowKey = broadcastDateKey_(row[1]); // B Date
    if (rowKey && rowKey > targetKey) {
      const targetRow = index + 2;
      sheet.insertRowsBefore(targetRow, 1);
      return {row: targetRow, inserted: true};
    }
  }
  return {row: lastDataRow + 1, inserted: false};
}

function broadcastDefaultRows_() {
  return [
    {done:true,date:"2026-07-06",time:"",title:"SHOPEE DAY",category:"NEW",audience:"6 月 | 7 月",pax:843,page:"KNEE 990",spend:421.5,sheetRow:2},
    {done:true,date:"2026-07-06",time:"",title:"SG SHOPEE DAY",category:"NEW",audience:"6 月 | 7 月",pax:313,page:"SG Page",spend:156.5,sheetRow:3},
    {done:true,date:"2026-07-14",time:"",title:"SHOPEE DAY",category:"NEW",audience:"6 月 | 7 月",pax:452,page:"KNEE 990",spend:226,sheetRow:4},
    {done:true,date:"2026-07-14",time:"",title:"SG SHOPEE DAY",category:"NEW",audience:"6 月 | 7 月",pax:368,page:"SG Page",spend:184,sheetRow:5},
    {done:true,date:"2026-07-15",time:"",title:"LastCall RM30 Voucher",category:"NEW",audience:"7 月",pax:244,page:"KNEE 990",spend:122,sheetRow:6},
    {done:true,date:"2026-07-17",time:"",title:"世界杯限定 Weekend Deal",category:"NEW",audience:"7 月",pax:248,page:"KNEE 990",spend:124,sheetRow:7},
    {done:true,date:"2026-07-18",time:"",title:"世界杯限定 Weekend Deal 2",category:"NEW",audience:"7 月",pax:167,page:"SG Page",spend:83.5,sheetRow:8},
    {done:true,date:"2026-07-18",time:"",title:"世界杯限定 Weekend Deal",category:"NEW",audience:"6 月",pax:715,page:"KNEE 990",spend:357.5,sheetRow:9},
    {done:true,date:"2026-07-23",time:"",title:"Early Bird Start",category:"EXSISTING",audience:"3 月 | 4 月 | 5 月",pax:83,page:"KNEE 990",spend:41.5,sheetRow:10},
    {done:true,date:"2026-07-23",time:"",title:"Early Bird Start",category:"EXSISTING",audience:"3 月 | 4 月 | 5 月",pax:46,page:"SG Page",spend:23,sheetRow:11},
    {done:true,date:"2026-07-24",time:"",title:"早鸟➕SG SHOPEE DAY",category:"NEW",audience:"6 月 | 7 月",pax:453,page:"SG Page",spend:226.5,sheetRow:12},
    {done:true,date:"2026-07-27",time:"",title:"🎬 Live 27/7",category:"EXSISTING",audience:"3 月 | 4 月 | 5 月 | 6 月",pax:82,page:"KNEE 990",spend:41,sheetRow:13},
    {done:true,date:"2026-07-27",time:"",title:"🎬 Live 27/7",category:"NEW",audience:"6 月 | 7 月",pax:1621,page:"KNEE 990",spend:810.5,sheetRow:14},
    {done:true,date:"2026-07-31",time:"",title:"早鸟 Last Call 2",category:"EXSISTING",audience:"All Repeat",pax:88,page:"Old Main Page",spend:44,sheetRow:15},
    {done:true,date:"2026-07-31",time:"",title:"早鸟 Last Call 2",category:"NEW",audience:"7 月",pax:382,page:"SG Page",spend:191,sheetRow:16},
    {done:true,date:"2026-07-31",time:"",title:"早鸟 Last Call 2",category:"EXSISTING",audience:"All Repeat",pax:61,page:"KNEE 990",spend:30.5,sheetRow:17},
    {done:true,date:"2026-07-31",time:"",title:"早鸟 Last Call 2",category:"EXSISTING",audience:"All Repeat",pax:44,page:"SG Page",spend:22,sheetRow:18}
  ].map(function(row) {
    row._key = row._key || broadcastRowKey_(row);
    row.preview = false;
    return row;
  });
}

function defaultBroadcastStore_() {
  return {
    version: 1,
    sheetLinks: {'2026-07': parseBroadcastSheetUrl_(BROADCAST_DEFAULT_SHEET_URL)},
    plans: {'2026-07': broadcastDefaultRows_()}
  };
}

function readBroadcastStore_() {
  const raw = PropertiesService.getScriptProperties().getProperty(BROADCAST_DASHBOARD_STORE_KEY);
  if (!raw) return defaultBroadcastStore_();
  try {
    const store = JSON.parse(raw);
    store.version = store.version || 1;
    store.sheetLinks = store.sheetLinks || {};
    store.plans = store.plans || {};
    if (!store.sheetLinks['2026-07']) store.sheetLinks['2026-07'] = parseBroadcastSheetUrl_(BROADCAST_DEFAULT_SHEET_URL);
    if (!Array.isArray(store.plans['2026-07']) || !store.plans['2026-07'].length) store.plans['2026-07'] = broadcastDefaultRows_();
    return store;
  } catch (err) {
    return defaultBroadcastStore_();
  }
}

function saveBroadcastStore_(store) {
  PropertiesService.getScriptProperties().setProperty(BROADCAST_DASHBOARD_STORE_KEY, JSON.stringify(store));
}

function parseBroadcastSheetUrl_(urlValue) {
  const url = String(urlValue || '').trim();
  const idMatch = url.match(/\/spreadsheets\/d\/([^\/?#]+)/);
  const gidMatch = url.match(/[?#&]gid=(\d+)/) || url.match(/#gid=(\d+)/);
  if (!idMatch) throw new Error('broadcast_sheet_url_invalid');
  return {url:url, spreadsheetId:idMatch[1], gid:gidMatch ? gidMatch[1] : '', sheetName:''};
}

function broadcastPlanMonth_(plan, monthValue) {
  const explicit = String(monthValue || '').trim();
  if (/^\d{4}-\d{2}$/.test(explicit)) return explicit;
  const dateKey = broadcastDateKey_(plan && plan.date);
  if (dateKey) return dateKey.slice(0, 7);
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM');
}

function broadcastRowKey_(row) {
  return [
    broadcastDateKey_(row && row.date),
    String(row && row.time || ''),
    String(row && row.title || ''),
    String(row && row.category || ''),
    String(row && row.page || ''),
    String(row && row.audience || '')
  ].join('||');
}

function normalizeBroadcastStorePlan_(plan, sheetRow) {
  const pax = Number(plan.pax || 0);
  const row = {
    _key: String(plan._key || '').trim() || broadcastRowKey_(plan),
    done: plan.done === true || plan.done === 'true',
    date: broadcastDateKey_(plan.date),
    time: String(plan.time || ''),
    title: String(plan.title || ''),
    category: String(plan.category || ''),
    audience: String(plan.audience || ''),
    pax: pax,
    page: String(plan.page || ''),
    spend: Number(plan.spend || (pax * 0.5) || 0),
    copy: String(plan.copy || plan.broadcastCopy || ''),
    sheetRow: Number(sheetRow || plan.sheetRow || plan.row || 0),
    preview: false
  };
  row._key = row._key || broadcastRowKey_(row);
  return row;
}

function getBroadcastSheetFromConfig_(config) {
  if (!config || !config.spreadsheetId) throw new Error('broadcast_sheet_link_required');
  const spreadsheet = SpreadsheetApp.openById(config.spreadsheetId);
  const gid = String(config.gid || '').trim();
  if (gid) {
    const sheets = spreadsheet.getSheets();
    for (let i = 0; i < sheets.length; i++) {
      if (String(sheets[i].getSheetId()) === gid) return sheets[i];
    }
  }
  if (config.sheetName) {
    const named = spreadsheet.getSheetByName(config.sheetName);
    if (named) return named;
  }
  const fallback = spreadsheet.getSheets()[0];
  if (!fallback) throw new Error('broadcast_sheet_tab_not_found');
  return fallback;
}

function updateBroadcastSheetConfig_(body) {
  const month = broadcastPlanMonth_({}, body.month);
  const config = parseBroadcastSheetUrl_(body.url || body.sheetUrl || '');
  const store = readBroadcastStore_();
  store.sheetLinks[month] = config;
  if (!Array.isArray(store.plans[month])) store.plans[month] = [];
  saveBroadcastStore_(store);
  return {ok:true, month:month, sheetConfig:config};
}

function getBroadcastSheetConfig_(monthValue) {
  const month = broadcastPlanMonth_({}, monthValue);
  const store = readBroadcastStore_();
  return {ok:true, month:month, sheetConfig:store.sheetLinks[month] || null};
}

function updateBroadcastPlan_(body) {
  const plan = body.plan || {};
  const action = String(body.action || 'update');
  const month = broadcastPlanMonth_(plan, body.month);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const store = readBroadcastStore_();
    store.plans[month] = Array.isArray(store.plans[month]) ? store.plans[month] : [];
    const config = store.sheetLinks[month] || (month === '2026-07' ? parseBroadcastSheetUrl_(BROADCAST_DEFAULT_SHEET_URL) : null);
    const sheet = getBroadcastSheetFromConfig_(config);
    let row = Number(plan.sheetRow || plan.row || 0);
    let inserted = false;
    const oldKey = String(plan._key || '').trim() || broadcastRowKey_(plan);

    if (action === 'delete') {
      if (!Number.isFinite(row) || row < 2) {
        const match = store.plans[month].find(function(item) {
          return item._key === oldKey || broadcastRowKey_(item) === oldKey;
        });
        row = Number(match && match.sheetRow || 0);
      }
      if (Number.isFinite(row) && row >= 2) {
        sheet.deleteRow(row);
        store.plans[month].forEach(function(item) {
          if (Number(item.sheetRow || 0) > row) item.sheetRow = Number(item.sheetRow) - 1;
        });
      }
      store.plans[month] = store.plans[month].filter(function(item) {
        return item._key !== oldKey && broadcastRowKey_(item) !== oldKey && Number(item.sheetRow || 0) !== row;
      });
      saveBroadcastStore_(store);
      SpreadsheetApp.flush();
      return {ok:true, action:'delete', sheet:sheet.getName(), row:row, rows:store.plans[month], sheetConfig:config};
    }

    if (action === 'append' || !row) {
      const reservation = nextBroadcastRowForDate_(sheet, plan.date);
      row = reservation.row;
      inserted = reservation.inserted === true;
      if (inserted) {
        store.plans[month].forEach(function(item) {
          if (Number(item.sheetRow || 0) >= row) item.sheetRow = Number(item.sheetRow) + 1;
        });
      }
    }
    if (!Number.isFinite(row) || row < 2) throw new Error('invalid_broadcast_row');

    const pax = Number(plan.pax || 0);
    const spend = Number(plan.spend || (pax * 0.5) || 0);
    const rowAH = [
      plan.done === true || plan.done === 'true',
      normalizeBroadcastDate_(plan.date),
      String(plan.title || ''),
      String(plan.category || ''),
      String(plan.audience || ''),
      pax || '',
      String(plan.page || ''),
      spend
    ];
    sheet.getRange(row, 1, 1, rowAH.length).setValues([rowAH]);
    sheet.getRange(row, 9).setValue(String(plan.copy || plan.broadcastCopy || ''));

    const storedPlan = normalizeBroadcastStorePlan_(plan, row);
    const existingIndex = store.plans[month].findIndex(function(item) {
      return item._key === oldKey || broadcastRowKey_(item) === oldKey || Number(item.sheetRow || 0) === row;
    });
    if (existingIndex >= 0) store.plans[month][existingIndex] = storedPlan;
    else store.plans[month].push(storedPlan);
    store.plans[month].sort(function(a, b) {
      return String(a.date || '').localeCompare(String(b.date || '')) ||
        String(a.time || '').localeCompare(String(b.time || '')) ||
        String(a.title || '').localeCompare(String(b.title || ''));
    });
    saveBroadcastStore_(store);
    SpreadsheetApp.flush();
    return {ok:true, action:action, sheet:sheet.getName(), row:row, inserted:inserted, pax:pax, spend:spend, rows:store.plans[month], sheetConfig:config};
  } finally {
    lock.releaseLock();
  }
}

function getBroadcastPlans_(monthValue) {
  const month = broadcastPlanMonth_({}, monthValue);
  const store = readBroadcastStore_();
  const rows = (store.plans[month] || []).map(function(row) {
    row.preview = false;
    row._key = row._key || broadcastRowKey_(row);
    return row;
  });
  return {ok:true, source:'dashboard_store', month:month, sheetConfig:store.sheetLinks[month] || null, rows:rows};
}

function defaultBroadcastTrackingPages_() {
  const now = new Date().toISOString();
  return [
    {id:'page_fb108701968299986', page_name:'ScaleStory 990', manychat_page_id:'fb108701968299986', dashboard_url:'https://app.manychat.com/fb108701968299986/dashboard', is_active:true, created_at:now, updated_at:now},
    {id:'page_fb111840620574302', page_name:'ScaleStory 968', manychat_page_id:'fb111840620574302', dashboard_url:'https://app.manychat.com/fb111840620574302/dashboard', is_active:true, created_at:now, updated_at:now},
    {id:'page_fb701760706347255', page_name:'ScaleStory 997 SG', manychat_page_id:'fb701760706347255', dashboard_url:'https://app.manychat.com/fb701760706347255/dashboard', is_active:true, created_at:now, updated_at:now}
  ];
}

function defaultBroadcastTrackingStore_() {
  return {
    version: 1,
    manychat_pages: defaultBroadcastTrackingPages_(),
    broadcast_campaigns: [],
    broadcast_leads: [],
    broadcast_orders: []
  };
}

function readBroadcastTrackingStore_() {
  const raw = PropertiesService.getScriptProperties().getProperty(BROADCAST_CAMPAIGN_TRACKING_STORE_KEY);
  let store;
  try {
    store = raw ? JSON.parse(raw) : defaultBroadcastTrackingStore_();
  } catch (err) {
    store = defaultBroadcastTrackingStore_();
  }
  store.version = store.version || 1;
  store.manychat_pages = Array.isArray(store.manychat_pages) ? store.manychat_pages : [];
  store.broadcast_campaigns = Array.isArray(store.broadcast_campaigns) ? store.broadcast_campaigns : [];
  store.broadcast_leads = Array.isArray(store.broadcast_leads) ? store.broadcast_leads : [];
  store.broadcast_orders = Array.isArray(store.broadcast_orders) ? store.broadcast_orders : [];
  const pagesById = {};
  store.manychat_pages.forEach(function(page) { pagesById[page.manychat_page_id] = page; });
  defaultBroadcastTrackingPages_().forEach(function(page) {
    if (!pagesById[page.manychat_page_id]) store.manychat_pages.push(page);
  });
  return store;
}

function saveBroadcastTrackingStore_(store) {
  PropertiesService.getScriptProperties().setProperty(BROADCAST_CAMPAIGN_TRACKING_STORE_KEY, JSON.stringify(store));
}

function trackingId_(prefix) {
  return prefix + '_' + Utilities.getUuid();
}

function trackingNumber_(value) {
  const number = Number(String(value || 0).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(number) ? number : 0;
}

function trackingDateKey_(value) {
  if (!value) return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const date = new Date(value);
  if (!isNaN(date.getTime())) return Utilities.formatDate(date, TZ, 'yyyy-MM-dd');
  const text = String(value || '').trim();
  const iso = text.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  return text;
}

function trackingPage_(store, manychatPageId) {
  const id = String(manychatPageId || '').trim();
  const page = store.manychat_pages.find(function(item) {
    return item.manychat_page_id === id && item.is_active !== false;
  });
  if (!page) throw new Error('manychat_page_not_found_' + id);
  return page;
}

function findTrackingCampaign_(store, pageId, campaignName) {
  const name = String(campaignName || '').trim();
  return store.broadcast_campaigns.find(function(item) {
    return item.manychat_page_id === pageId && String(item.campaign_name || '').trim() === name;
  }) || null;
}

function broadcastCampaignNameFromBody_(body) {
  return String(
    body.campaign_name ||
    body.last_broadcast_campaign ||
    ''
  ).trim();
}

function broadcastLeadResponseFromBody_(body) {
  return String(
    body.response_text ||
    body.customer_response ||
    body.last_broadcast_respon ||
    body.last_broadcast_response ||
    ''
  ).trim();
}

function upsertBroadcastCampaign_(body) {
  const now = new Date().toISOString();
  const store = readBroadcastTrackingStore_();
  const page = trackingPage_(store, body.manychat_page_id);
  const campaignName = broadcastCampaignNameFromBody_(body);
  if (!campaignName) throw new Error('campaign_name_required');
  let campaign = findTrackingCampaign_(store, page.manychat_page_id, campaignName);
  const alreadyExists = Boolean(campaign);
  if (!campaign) {
    campaign = {
      id: trackingId_('campaign'),
      manychat_page_id: page.manychat_page_id,
      campaign_name: campaignName,
      broadcast_date: trackingDateKey_(body.broadcast_date || body.date),
      total_spending: trackingNumber_(body.total_spending),
      created_at: now,
      updated_at: now
    };
    store.broadcast_campaigns.push(campaign);
  } else {
    campaign.broadcast_date = trackingDateKey_(body.broadcast_date || campaign.broadcast_date);
    if (Object.prototype.hasOwnProperty.call(body, 'total_spending')) campaign.total_spending = trackingNumber_(body.total_spending);
    campaign.updated_at = now;
  }
  saveBroadcastTrackingStore_(store);
  return {ok:true, already_exists:alreadyExists, page:page, campaign:campaign};
}

function recordBroadcastLead_(body) {
  const now = new Date().toISOString();
  const store = readBroadcastTrackingStore_();
  const page = trackingPage_(store, body.manychat_page_id);
  const campaign = findTrackingCampaign_(store, page.manychat_page_id, broadcastCampaignNameFromBody_(body));
  if (!campaign) throw new Error('campaign_not_found_send_broadcast_campaign_first');
  const contactId = String(body.manychat_contact_id || '').trim();
  if (!contactId) throw new Error('manychat_contact_id_required');
  const existing = store.broadcast_leads.find(function(item) {
    return item.campaign_id === campaign.id && item.manychat_contact_id === contactId;
  });
  if (existing) return {ok:true, already_exists:true, page:page, campaign:campaign, lead:existing};
  const lead = {
    id: trackingId_('lead'),
    campaign_id: campaign.id,
    manychat_page_id: page.manychat_page_id,
    manychat_contact_id: contactId,
    customer_name: String(body.customer_name || ''),
    response_text: broadcastLeadResponseFromBody_(body),
    lead_date: body.lead_date || now,
    created_at: now
  };
  store.broadcast_leads.push(lead);
  saveBroadcastTrackingStore_(store);
  return {ok:true, already_exists:false, page:page, campaign:campaign, lead:lead};
}

function recordBroadcastOrder_(body) {
  const now = new Date().toISOString();
  const store = readBroadcastTrackingStore_();
  const page = trackingPage_(store, body.manychat_page_id);
  const campaign = findTrackingCampaign_(store, page.manychat_page_id, broadcastCampaignNameFromBody_(body));
  if (!campaign) throw new Error('campaign_not_found_send_broadcast_campaign_first');
  const orderId = String(body.order_id || '').trim();
  if (!orderId) throw new Error('order_id_required');
  const existing = store.broadcast_orders.find(function(item) {
    return item.manychat_page_id === page.manychat_page_id && item.order_id === orderId;
  });
  if (existing) return {ok:true, already_exists:true, page:page, campaign:campaign, order:existing};
  const order = {
    id: trackingId_('order'),
    campaign_id: campaign.id,
    manychat_page_id: page.manychat_page_id,
    order_id: orderId,
    manychat_contact_id: String(body.manychat_contact_id || ''),
    customer_name: String(body.customer_name || ''),
    order_amount: trackingNumber_(body.order_amount),
    order_date: body.order_date || now,
    created_at: now,
    updated_at: now
  };
  store.broadcast_orders.push(order);
  saveBroadcastTrackingStore_(store);
  return {ok:true, already_exists:false, page:page, campaign:campaign, order:order};
}

function getBroadcastTracking_(params) {
  const store = readBroadcastTrackingStore_();
  const pageFilter = String(params.page || params.manychat_page_id || 'all').trim();
  const search = String(params.search || '').trim().toLowerCase();
  const dateFrom = String(params.date_from || '').trim();
  const dateTo = String(params.date_to || '').trim();
  const pagesById = {};
  store.manychat_pages.forEach(function(page) { pagesById[page.manychat_page_id] = page; });
  let campaigns = store.broadcast_campaigns.slice();
  if (pageFilter && pageFilter !== 'all') campaigns = campaigns.filter(function(item) { return item.manychat_page_id === pageFilter; });
  if (dateFrom) campaigns = campaigns.filter(function(item) { return String(item.broadcast_date || '') >= dateFrom; });
  if (dateTo) campaigns = campaigns.filter(function(item) { return String(item.broadcast_date || '') <= dateTo; });
  if (search) campaigns = campaigns.filter(function(item) {
    const page = pagesById[item.manychat_page_id] || {};
    return (String(item.campaign_name || '') + ' ' + String(page.page_name || '') + ' ' + String(item.manychat_page_id || '')).toLowerCase().indexOf(search) >= 0;
  });
  const rows = campaigns.map(function(campaign) {
    const leads = store.broadcast_leads.filter(function(item) { return item.campaign_id === campaign.id; });
    const orders = store.broadcast_orders.filter(function(item) { return item.campaign_id === campaign.id; });
    const totalSales = orders.reduce(function(sum, order) { return sum + trackingNumber_(order.order_amount); }, 0);
    const totalSpending = trackingNumber_(campaign.total_spending);
    return {
      id: campaign.id,
      manychat_page_id: campaign.manychat_page_id,
      page_name: (pagesById[campaign.manychat_page_id] || {}).page_name || campaign.manychat_page_id,
      dashboard_url: (pagesById[campaign.manychat_page_id] || {}).dashboard_url || '',
      broadcast_date: campaign.broadcast_date,
      campaign_name: campaign.campaign_name,
      leads: leads.length,
      total_spending: totalSpending,
      total_sales: totalSales,
      roas: totalSpending > 0 ? totalSales / totalSpending : null,
      orders: orders
    };
  }).sort(function(a, b) {
    return String(b.broadcast_date || '').localeCompare(String(a.broadcast_date || '')) ||
      String(a.page_name || '').localeCompare(String(b.page_name || '')) ||
      String(a.campaign_name || '').localeCompare(String(b.campaign_name || ''));
  });
  const totalSpending = rows.reduce(function(sum, row) { return sum + trackingNumber_(row.total_spending); }, 0);
  const totalSales = rows.reduce(function(sum, row) { return sum + trackingNumber_(row.total_sales); }, 0);
  return {
    ok:true,
    pages:store.manychat_pages,
    campaigns:rows,
    summary:{
      total_campaigns:rows.length,
      total_leads:rows.reduce(function(sum, row) { return sum + Number(row.leads || 0); }, 0),
      total_spending:totalSpending,
      total_sales:totalSales,
      overall_roas:totalSpending > 0 ? totalSales / totalSpending : null
    }
  };
}

function getBroadcastRawRows_(limitValue) {
  const spreadsheet = SpreadsheetApp.openById(BROADCAST_SHEET_ID);
  const sheet = spreadsheet.getSheetByName(BROADCAST_SHEET_NAME);
  if (!sheet) throw new Error('broadcast_sheet_tab_not_found_' + BROADCAST_SHEET_NAME);
  const limit = Math.max(1, Math.min(Number(limitValue || 10), 25));
  const last = Math.max(1, Math.min(sheet.getLastRow(), limit));
  const width = Math.max(1, Math.min(sheet.getLastColumn(), 20));
  const rows = sheet.getRange(1, 1, last, width).getDisplayValues();
  return {ok:true, sheet:sheet.getName(), rows:rows};
}

function paymentLinkId_() {
  return 'payment_link_' + Utilities.getUuid();
}

function normalizePaymentLink_(value) {
  value = value || {};
  const currency = String(value.currency || '').trim().toUpperCase();
  const amount = Number(String(value.amount || '').replace(/[^0-9.]/g, ''));
  const url = String(value.url || value.link || '').trim();
  if (['MYR', 'SGD', 'HKD'].indexOf(currency) < 0) throw new Error('payment_link_currency_invalid');
  if (!isFinite(amount) || amount <= 0) throw new Error('payment_link_amount_invalid');
  if (!/^https?:\/\//i.test(url)) throw new Error('payment_link_url_invalid');
  return {
    id: String(value.id || '').trim() || paymentLinkId_(),
    currency: currency,
    amount: amount,
    url: url,
    created_at: String(value.created_at || new Date().toISOString()),
    updated_at: new Date().toISOString()
  };
}

function importPaymentLinkLibrary_() {
  const spreadsheet = SpreadsheetApp.openById(PAYMENT_LINK_SOURCE_SHEET_ID);
  const tabs = [
    {name:'MYR', currency:'MYR'},
    {name:'SG', currency:'SGD'},
    {name:'HK', currency:'HKD'}
  ];
  const links = [];
  tabs.forEach(function(tab) {
    const sheet = spreadsheet.getSheetByName(tab.name);
    if (!sheet || sheet.getLastRow() < 1) return;
    const rows = sheet.getRange(1, 2, sheet.getLastRow(), 2).getDisplayValues();
    const richRows = sheet.getRange(1, 2, sheet.getLastRow(), 2).getRichTextValues();
    rows.forEach(function(row, index) {
      const amount = Number(String(row[0] || '').replace(/[^0-9.]/g, ''));
      const richUrl = richRows[index] && richRows[index][1] && richRows[index][1].getLinkUrl();
      const url = String(richUrl || row[1] || '').trim();
      if (!isFinite(amount) || amount <= 0 || !/^https?:\/\//i.test(url)) return;
      links.push(normalizePaymentLink_({currency:tab.currency, amount:amount, url:url}));
    });
  });
  return {version:1, imported_at:new Date().toISOString(), links:links};
}

function readPaymentLinkLibrary_() {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty(PAYMENT_LINK_LIBRARY_STORE_KEY);
  if (!raw) {
    const imported = importPaymentLinkLibrary_();
    props.setProperty(PAYMENT_LINK_LIBRARY_STORE_KEY, JSON.stringify(imported));
    return imported;
  }
  try {
    const store = JSON.parse(raw);
    store.version = 1;
    store.links = Array.isArray(store.links) ? store.links : [];
    return store;
  } catch (err) {
    throw new Error('payment_link_library_invalid');
  }
}

function savePaymentLinkLibrary_(store) {
  store.version = 1;
  store.links = Array.isArray(store.links) ? store.links : [];
  PropertiesService.getScriptProperties().setProperty(PAYMENT_LINK_LIBRARY_STORE_KEY, JSON.stringify(store));
}

function getPaymentLinkLibrary_() {
  const store = readPaymentLinkLibrary_();
  const links = store.links.slice().sort(function(a, b) {
    return String(a.currency || '').localeCompare(String(b.currency || '')) || Number(a.amount || 0) - Number(b.amount || 0);
  });
  return {ok:true, links:links, imported_at:store.imported_at || ''};
}

function upsertPaymentLink_(body) {
  const store = readPaymentLinkLibrary_();
  const id = String(body.id || '').trim();
  const existing = id ? store.links.find(function(item) { return item.id === id; }) : null;
  const link = normalizePaymentLink_({
    id:id,
    currency:body.currency,
    amount:body.amount,
    url:body.url,
    created_at:existing && existing.created_at
  });
  const index = store.links.findIndex(function(item) { return item.id === id; });
  if (id && index < 0) throw new Error('payment_link_not_found');
  if (index >= 0) store.links[index] = link;
  else store.links.push(link);
  savePaymentLinkLibrary_(store);
  return {ok:true, link:link};
}

function deletePaymentLink_(body) {
  const id = String(body.id || '').trim();
  if (!id) throw new Error('payment_link_id_required');
  const store = readPaymentLinkLibrary_();
  const before = store.links.length;
  store.links = store.links.filter(function(item) { return item.id !== id; });
  if (before === store.links.length) throw new Error('payment_link_not_found');
  savePaymentLinkLibrary_(store);
  return {ok:true, id:id};
}

function doPost(e) {
  if (!authorized_(e)) return json_({ok: false, error: 'unauthorized'});
  let body = {};
  try {
    body = JSON.parse((e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ok: false, error: 'invalid_json'});
  }

  const now = new Date();
  const date = body.event_date || Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  const account = safe_(body.account || e.parameter.account || DEFAULT_ACCOUNT) || DEFAULT_ACCOUNT;
  const rawType = body.event_type || e.parameter.event_type || '';
  const type = normalizedType_(body, rawType);
  if (type === 'order_entry') {
    try {
      return json_(appendOrderEntries_(body));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(body.event_type || e.parameter.event_type || '') === 'order_update_date' || type === 'order_update_date') {
    try {
      return json_(updateOrderEntryDate_(body));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(body.event_type || e.parameter.event_type || '') === 'order_update' || type === 'order_update') {
    try {
      return json_(updateOrderEntry_(body));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(body.event_type || e.parameter.event_type || '') === 'order_delete' || type === 'order_delete') {
    try {
      return json_(deleteOrderEntry_(body));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(body.event_type || e.parameter.event_type || '') === 'broadcast_plan_update' || type === 'broadcast_plan_update') {
    try {
      return json_(updateBroadcastPlan_(body));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(body.event_type || e.parameter.event_type || '') === 'broadcast_sheet_config' || type === 'broadcast_sheet_config') {
    try {
      return json_(updateBroadcastSheetConfig_(body));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(body.event_type || e.parameter.event_type || '') === 'broadcast_campaign' || type === 'broadcast_campaign') {
    try {
      return json_(upsertBroadcastCampaign_(body));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(body.event_type || e.parameter.event_type || '') === 'broadcast_lead' || type === 'broadcast_lead') {
    try {
      return json_(recordBroadcastLead_(body));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(body.event_type || e.parameter.event_type || '') === 'broadcast_order' || type === 'broadcast_order') {
    try {
      return json_(recordBroadcastOrder_(body));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(body.event_type || e.parameter.event_type || '') === 'payment_link_upsert') {
    try {
      return json_(upsertPaymentLink_(body));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(body.event_type || e.parameter.event_type || '') === 'payment_link_delete') {
    try {
      return json_(deletePaymentLink_(body));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (!type) {
    return json_({ok:false, error:'event_type_required'});
  }
  const contact = contactFrom_(body, now);
  const props = PropertiesService.getScriptProperties();
  const stableContactKey = contactKey_(contact);
  const contactStateKey = stableContactKey ? stateKey_(account, stableContactKey) : '';
  const previous = contactStateKey && props.getProperty(contactStateKey)
    ? JSON.parse(props.getProperty(contactStateKey)) : {};
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const day = readDay_(account, date);
    addEvent_(day, type, contact, body, now);
    addPmTags_(day, contact);
    if (type === 'pending') {
      if (addContact_(day, 'pending', contact)) {
        day.counts.pending = (day.contacts.pending || []).length;
        setContactState_(contactStateKey, {status:'pending', pending_date:date});
      }
    } else if (type === 'after_payment') {
      if (addContact_(day, 'after_payment', contact)) {
        day.counts.after_payment = (day.contacts.after_payment || []).length;
        removeContact_(day, 'pending', contact);
        if (previous.status === 'pending' && previous.pending_date) {
          const pendingDay = previous.pending_date === date ? day : readDay_(account, previous.pending_date);
          removeContact_(pendingDay, 'pending', contact);
          pendingDay.counts.pending = (pendingDay.contacts.pending || []).length;
          pendingDay.updated_at = now.toISOString();
          if (previous.pending_date !== date) saveDay_(pendingDay);
        }
        removePendingFromStoredDays_(account, contact, date);
        setContactState_(contactStateKey, {status:'completed', completed_date:date});
      }
    } else if (type === 'pm_subscribed') {
      addContact_(day, 'pm', contact);
      day.counts.pm = (day.contacts.pm || []).length;
    } else if (type === 'customer_message') {
      addContact_(day, 'active', contact);
      day.counts.active = (day.contacts.active || []).length;
    } else if (type === 'page_reply') {
      addContact_(day, 'page_reply', contact);
      day.counts.page_reply = (day.contacts.page_reply || []).length;
    } else if (type === 'tag_added') {
      addContact_(day, 'tag_added', contact);
      day.counts.tag_added = (day.contacts.tag_added || []).length;
    } else {
      day.counts[type] = (day.counts[type] || 0) + 1;
      addContact_(day, type, contact);
    }
    day.updated_at = now.toISOString();
    saveDay_(day);
  } finally {
    lock.releaseLock();
  }
  return json_({ok:true, account:account, event_date:date, event_type:type});
}

function doGet(e) {
  if (!authorized_(e)) return json_({ok:false, error:'unauthorized'});
  const date = e.parameter.date || Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  if (String(e.parameter.action || '') === 'order_entries') {
    try {
      return json_(getOrderEntries_(date));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(e.parameter.action || '') === 'restore_order_entries_from_sheet') {
    try {
      return json_(restoreOrderEntriesFromSheet_(date));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(e.parameter.action || '') === 'storage_status') {
    try {
      return json_({ok:true, stats:propertyStorageStats_()});
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(e.parameter.action || '') === 'storage_cleanup') {
    try {
      return json_({ok:true, stats:pruneScriptStorage_()});
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(e.parameter.action || '') === 'broadcast_plans') {
    try {
      return json_(getBroadcastPlans_(e.parameter.month || ''));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(e.parameter.action || '') === 'broadcast_sheet_config') {
    try {
      return json_(getBroadcastSheetConfig_(e.parameter.month || ''));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(e.parameter.action || '') === 'broadcast_tracking') {
    try {
      return json_(getBroadcastTracking_(e.parameter || {}));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(e.parameter.action || '') === 'broadcast_raw') {
    try {
      return json_(getBroadcastRawRows_(e.parameter.limit || 10));
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(e.parameter.action || '') === 'payment_links') {
    try {
      return json_(getPaymentLinkLibrary_());
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  if (String(e.parameter.action || '') === 'payment_links_import') {
    try {
      return json_({ok:true, links:importPaymentLinkLibrary_().links});
    } catch (err) {
      return json_({ok:false, error:String(err && err.message || err)});
    }
  }
  const account = safe_(e.parameter.account || DEFAULT_ACCOUNT) || DEFAULT_ACCOUNT;
  return json_({ok:true, report:readDay_(account, date)});
}

function setup() {
  return 'ready';
}
