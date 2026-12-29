import { useState } from 'react';
import { persistStorage, promptInstall, useApp } from './pwa';

/** Settings panel: install the table as an app, and whether it can open offline. */
export function AppPanel() {
  const a = useApp();
  const [note, setNote] = useState('');
  const install = async () => { setNote(''); const ok = await promptInstall(); if (!ok) setNote('Not installed. The browser\'s own menu can install it later.'); };
  const keep = async () => { const ok = await persistStorage(); setNote(ok ? 'The browser will keep cards and art on this device.' : ok === false ? 'The browser did not agree to keep storage. Installing the app usually changes that.' : 'This browser cannot be asked to keep storage.'); };
  const how = a.platform === 'ios'
    ? 'In Safari, open the Share menu and choose "Add to Home Screen".'
    : a.platform === 'android'
      ? 'In Chrome, open the ⋮ menu and choose "Install app" or "Add to Home screen".'
      : 'In Chrome or Edge, use the install icon at the right end of the address bar, or the install item in the browser\'s menu.';
  return (
    <section className="panel">
      <h2>Install the app</h2>
      {a.standalone || a.installed
        ? <p>The table is installed and running in its own window.</p>
        : (<>
          <p>The table can be installed as an app: its own window and icon, no address bar, and it opens without an internet connection once loaded. The browser tab keeps working as before.</p>
          <div className="row">
            {a.canPrompt && <button className="primary" onClick={install}>Install app</button>}
            {!a.canPrompt && <p className="note">{how}</p>}
          </div>
        </>)}
      <p className="note">
        {a.offlineReady ? 'Ready to open offline on this device.' : 'Offline use starts after this page has loaded once from the live site.'}
        {' '}Offline, games against the AI and hotseat games work with the cards and art already on this device. Card Sync, account saving and online games need a connection.
        {!a.online && ' You are offline now.'}
      </p>
      {a.persisted === false && <div className="row"><button onClick={keep}>Keep cards and art on this device</button><span className="note">Asks the browser not to clear them when the disk is short of space.</span></div>}
      {note && <p className="note" role="status">{note}</p>}
    </section>
  );
}
