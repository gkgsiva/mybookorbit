# New-book alerts

BookOrbit tells you when an author or series you follow has a new book, and when a MyAnonamouse download ends. The message appears under the bell and, if you turn that on, as a notification on your phone or computer while BookOrbit is closed.

## Turn it on

1. **Follow** an author or series collection: open the collection and turn on following. Author collections look at Audible, so **Discover** and its Audible source have to be enabled.
2. **On a device:** open **Settings**, then **Notifications**, and turn on **Notifications on this device**. **Send a test** shows whether it works. Do this on each device.
   - **iPhone and iPad** (iOS 16.4 or later): add BookOrbit to the Home Screen first and open it from there. Safari itself cannot do this.
   - Signing out turns it off on that device.
3. The same page has a level for **Followed authors and series** and for **MyAnonamouse downloads**. Off means neither the bell nor your devices.

## What you hear about

- **New books:** one message per check of a collection, however many books it found. A tap opens the collection.
- **Not announced:** what the first check of a collection finds, books already in the library, books that another of your collections found first, books that came out more than 180 days ago, and what **Check now** finds while you are looking.
- **Downloads:** the book is ready, the torrent holds several books and you have to choose one, or the download failed. Each is sent once.

Notifications on devices are in English. Under the bell they are in your language.

## Checks need a server that is awake

Each followed collection is checked once every 24 hours, and an Eco dyno sleeps when nobody uses the app. Then the check only happens when you open BookOrbit. To hear about books without opening it, let something open its address once a day:

- **The MyAnonamouse helper** does this by itself when `BOOKORBIT_URL` is set (update it to the current version). `BOOKORBIT_DAILY_WAKE=false` stops it.
- **Without the helper:** any scheduled job or uptime service that opens the address of the app once a day.

A dyno then stays awake for about 30 minutes, which is long enough for the checks.

## Good to know

- Messages go through the push service of the browser: Apple, Google, Mozilla or Microsoft. They are encrypted, so those services cannot read them.
- The server's key for these services is derived from `JWT_SECRET`. After changing that, a device gets notifications again once BookOrbit has been opened on it.
- Set `APP_URL` to the public `https://` address. Push services get it as the contact address.
- Devices are stored in `cloud_push_subscriptions` (cloud migration), at most 20 for each user. One that no longer exists is removed at the next message.
