# TabNap

A small Safari extension that puts idle tabs to sleep to free memory, then brings them back where you left off.

When you click a sleeping tab, TabNap goes back to the original page and restores your scroll position, without Safari's reload banner.

> **Status:** early personal project (0.1.0). The core features have been tested in Safari 27.3 on macOS using local test pages. It hasn't been tested widely on real websites.

## What it does

- Sleeps tabs you haven't looked at for 30 minutes. You can change the time or turn this off.
- Sleeps all other tabs at once from the toolbar button.
- Keeps a list of the last 200 pages it put to sleep, as a backup.

## What it leaves awake

- The tab you're looking at in each window
- Tabs playing audio or video. Idle time counts from when audio stops.
- Tabs with text you've typed into a field
- Pinned and private tabs
- Sites on your never-sleep list, which starts with a few such as Gmail, Google Docs and Figma

## Install

TabNap isn't on the App Store. To try it as a temporary extension:

1. Download or clone this repository.
2. In Safari, open Settings > Advanced and turn on **Show features for web developers**.
3. In the Developer tab, click **Add Temporary Extension...** and choose the TabNap folder.
4. Turn on TabNap in the Extensions tab and allow it on the websites you want it to manage.

Safari removes temporary extensions when it quits, so you'll need to add it again next time. Wake any sleeping tabs you care about before you quit.

## Good to know

- **Waking usually reloads the page.** Your scroll position is restored, but anything the page held only in memory can be lost.
- **Memory isn't always freed right away.** In testing, two of three tabs freed their memory immediately. Safari held on to the third tab's memory for several minutes.
- **Silent videos count as playing,** so they keep a tab awake.

## Privacy

TabNap has no servers or analytics and doesn't send your data anywhere. Settings, the recently slept list and details of sleeping tabs are stored locally in Safari.

It asks for access to websites so it can check for playing media and unsaved text, and restore your scroll position.

## Files

| File | Purpose |
|---|---|
| `background.js` | Decides which tabs to sleep and tracks sleeping tabs |
| `content.js` | Notices typed text and restores scroll position |
| `sleep.html`, `sleep.js` | The page a sleeping tab shows, and how it wakes |
| `popup.html`, `popup.js` | The toolbar menu and settings |
