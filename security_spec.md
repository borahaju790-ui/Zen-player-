# Security Specification & Threat Model (AkaiPlay)

## 1. Data Invariants
1. **PII Isolation**: User email addresses live strictly in `users_private/{userId}` and are readable/writable only by `request.auth.uid == userId`. `users_public/{userId}` and `friend_codes/{friendCode}` contain zero email, phone, or sensitive fields.
2. **Identity Integrity**: Every write asserting ownership (`userId`, `uid`, `requestedBy`, `senderId`) must match `request.auth.uid`, and `request.auth.token.email_verified == true` is required for all writes.
3. **Master Gate on Chat Messages**: A message in `chats/{chatId}/messages/{messageId}` cannot be read or written unless the user is a verified member of the parent `chats/{chatId}` document AND an accepted `friendships/{chatId}` exists.
4. **Immutable Temporal & Ownership Fields**: `createdAt`, `uid`, `userId`, `userA`, `userB`, `requestedBy`, and `senderId` cannot be altered after creation. Timestamps must equal `request.time`.
5. **Terminal State Locking on Friendships**: Once a `Friendship` reaches `declined`, it cannot transition back to `accepted` or `pending` without deleting and recreating.
6. **Strict Path & Payload Bounds**: Every document ID matches `^[a-zA-Z0-9_\-]+$`, and every string and array has bounded `.size()` checks.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on Public Profile**: `{ uid: "u1", friendCode: "AKAI-123456", displayName: "A", updatedAt: serverTimestamp, isAdmin: true }` -> Rejected by `keys().hasOnly(...)`.
2. **Identity Spoofing on Friendship Request**: User B sends `{ requestedBy: "userA", userA: "userA", userB: "userB", ... }` -> Rejected (`requestedBy != request.auth.uid`).
3. **Self-Accepting Friend Request**: Requester (`userA`) attempts to update `status` from `pending` to `accepted` -> Rejected (`request.auth.uid != existing().requestedBy`).
4. **PII Snooping**: User B attempts `getDoc('/users_private/userA')` -> Rejected (`!isOwner('userA')`).
5. **Unauthenticated List Scrape**: Unauthenticated or signed-in user runs `getDocs(collection(db, 'friendships'))` without `array-contains` UID filter -> Rejected (`request.auth.uid in resource.data.users`).
6. **Chat Intrusion**: User C attempts to read or write `chats/userA_userB/messages/msg1` -> Rejected by Master Gate `get(/databases/.../chats/userA_userB)`.
7. **Chat Creation Without Accepted Friendship**: User A tries to create `chats/userA_userB` while `friendships/userA_userB` is still `pending` or non-existent -> Rejected by `get(/databases/.../friendships/...)`.
8. **ID Poisoning**: Creating `users_public/bad$id!!` or 500-char doc ID -> Rejected by `isValidId()`.
9. **Client Timestamp Forgery**: Creating a message with `createdAt: "2099-01-01T00:00:00Z"` -> Rejected (`incoming().createdAt == request.time`).
10. **Value Poisoning on Update**: Updating `chats/{chatId}` `lastMessage` with a 10,000-char string -> Rejected by `isValidChatRoom(incoming())`.
11. **Terminal State Bypass**: Trying to update `friendships/{id}.status` from `'declined'` to `'accepted'` -> Rejected (`existing().status == 'pending'`).
12. **Watch History Cross-User Tampering**: User B tries to write `users_private/userA/watch_history/h1` -> Rejected (`!isOwner('userA')`).
