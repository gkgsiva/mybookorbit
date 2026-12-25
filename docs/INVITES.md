# Inviting people with one link

This fork adds a shared invite link. Anyone who opens it can ask for an account, and nobody gets in until an admin approves them.

## Steps

1. Sign in as an admin and open **Settings > Server > Users & Access > Users** (`/settings/admin/users`).
2. In the **Invite link** card, click **Create invite link**, then **Copy link**. It looks like `https://<your app>/join/<token>`.
3. Send the link to the people you want to invite. They fill in a username, name, email and password, and see "Your request is waiting for approval".
4. Their requests show up under **Pending requests** on the same page. Click **Approve** to turn the account on, or **Reject** to delete it.
5. Approved accounts get the **Starting libraries** from "Defaults for new accounts" and no other permissions. Open the person in the user list to change their permissions, library access or content limits.

**New link** replaces the link (the old one stops working right away). **Turn off** stops all signups through the link. Requests already sent stay in the list either way.

## Notes

- It needs password sign-in turned on. No environment variables are involved; the link lives in the database (`signup_invite_links`, `signup_requests`, migration `0195_signup_invites.sql`).
- The link works even when **Allow self-registration** is off. That toggle still controls the public `/register` page, whose accounts are not held for approval.
- A pending person who tries to sign in gets the normal "Invalid credentials" message until they are approved.
- Signups through the link are limited to 3 a minute per address.
- Who can manage the link and approve: anyone with the Manage users permission.
