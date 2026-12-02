/**
 * Translates a work order note into English for the portal, with Google Workspace's own
 * translator: free under Nova's Workspace, no new account, no card.
 *
 * Deploy, once, signed in as a Nova Workspace user:
 *  1. script.google.com → New project. Name it "Portal translate".
 *  2. Replace Code.gs with this file.
 *  3. Project Settings (gear) → Script properties → Add: SECRET = a long random string.
 *  4. Deploy → New deployment → type Web app.
 *       Execute as: Me.   Who has access: Anyone.
 *     ("Anyone" is how a server can call it; the secret is what keeps everyone else out.)
 *  5. Copy the Web app URL.
 *  6. In Vercel (nova-insurance → Settings → Environment Variables), for Production:
 *       TRANSLATE_URL    = the Web app URL
 *       TRANSLATE_SECRET = the same string as SECRET
 *     and redeploy.
 *
 * A later edit to this code needs Deploy → Manage deployments → edit → New version, or the
 * URL keeps serving the old code.
 *
 * Request:  POST {"text": "...", "secret": "..."}
 * Answer:   {"translated": "...", "detectedLanguage": "es"} or {"error": "..."}
 */
function doPost(e) {
  var out;
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var secret = PropertiesService.getScriptProperties().getProperty('SECRET');
    if (!secret || body.secret !== secret) {
      out = { error: 'not allowed' };
    } else {
      var text = String(body.text || '');
      if (!text.trim()) {
        out = { translated: '', detectedLanguage: '' };
      } else {
        // An empty source language lets Google say what it was.
        var translated = LanguageApp.translate(text, '', 'en');
        out = { translated: translated, detectedLanguage: detect_(text, translated) };
      }
    }
  } catch (err) {
    out = { error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/* LanguageApp does not say what it detected. Unchanged text was English already; otherwise
   it is taken to be Spanish, which is what the techs write in. Display only — nothing is
   decided on it. */
function detect_(text, translated) {
  return text.trim().toLowerCase() === String(translated).trim().toLowerCase() ? 'en' : 'es';
}
