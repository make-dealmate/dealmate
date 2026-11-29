// Deploy as the Dealmate operator. Script Properties and Vercel hold the shared token.
function doPost(event) {
  const result = sent => ContentService.createTextOutput(JSON.stringify({ sent }))
    .setMimeType(ContentService.MimeType.JSON);
  if (!event.postData || event.postData.length > 16384) return result(false);
  let data;
  try { data = JSON.parse(event.postData.contents); } catch { return result(false); }
  if (!data || typeof data !== 'object') return result(false);
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('CONTACT_SCRIPT_TOKEN');
  if (!token || data.token !== token || typeof data.body !== 'string' || data.body.length > 4096 ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(data.id)) return result(false);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return result(false);
  try {
    const key = 'contact:' + data.id;
    const now = Date.now();
    const records = props.getProperties();
    let recent = 0;
    for (const name of Object.keys(records)) {
      if (!name.startsWith('contact:')) continue;
      const [timestamp, status] = records[name].split('|');
      const age = now - Number(timestamp);
      if (age > 48 * 3600000) props.deleteProperty(name);
      else if (name === key) return result(status === 'sent');
      else if (age < 60000) recent++;
    }
    if (recent >= 5 || MailApp.getRemainingDailyQuota() < 1) return result(false);
    // Keep an uncertain send from being sent again after a timeout.
    props.setProperty(key, now + '|pending');
    MailApp.sendEmail('makedealmate@gmail.com', '[Dealmate] 홈페이지 문의', data.body);
    props.setProperty(key, now + '|sent');
    return result(true);
  } finally {
    lock.releaseLock();
  }
}
