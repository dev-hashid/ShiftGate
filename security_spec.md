# ShiftGate Security Specification (Phase 0)

## Data Invariants
1. Only verified authenticated users (`request.auth != null && request.auth.token.email_verified == true`) can write attendance records.
2. Only shop administrators (`shanuscp1@gmail.com` with verified email or UID listed in `/admins/{uid}`) can modify `/shopSettings/{shopId}`, promote staff roles, edit hourly pay rates, or alter completed shifts.
3. Employee PII (`email`, `hourlyRate`) in `/employees/{employeeId}` is strictly restricted to the owning employee or a shop administrator; employees cannot read other employees' profiles or shifts.
4. Once a shift reaches terminal state `status == 'completed'`, employees cannot edit or reopen it.
5. Employees cannot backdate `clockInAt`, `createdAt`, or `updatedAt`; server `request.time` is strictly enforced on creation and updates.
6. Every document write enforces exact allowlisted keys (`hasOnly`) and strict field type/size bounds to prevent shadow fields and payload bloat.

## Adversarial Payloads ("Dirty Dozen")
1. **Admin Self-Escalation**: Employee creates `/employees/{uid}` with `role: "admin"` -> DENIED.
2. **Hourly Rate Tampering**: Employee updates `/employees/{uid}` changing `hourlyRate` -> DENIED.
3. **Geofence Modification by Employee**: Non-admin updates `/shopSettings/default` with `radiusMeters: 999999` -> DENIED.
4. **Ghost / Shadow Field Injection**: Employee creates `/shifts/{id}` with extra `isApproved: true` key -> DENIED.
5. **Identity Spoofing on Shift Create**: Employee creates `/shifts/{id}` with `employeeId: "other_uid"` -> DENIED.
6. **Completed Shift Tampering**: Employee updates a `completed` shift to inflate `overtimeMinutes` -> DENIED.
7. **Timestamp Forgery**: Employee creates shift with client-forged `clockInAt` != `request.time` -> DENIED.
8. **Cross-Employee PII Scrape**: Employee calls `get` or `list` on `/employees` without `uid == auth.uid` -> DENIED.
9. **Cross-Employee Shift Scrape**: Employee lists `/shifts` belonging to another employee -> DENIED.
10. **Unverified Admin Email Spoof**: Caller has admin email claim with `email_verified: false` -> DENIED.
11. **Oversized Document ID Poisoning**: Caller writes `/shifts/<300-char-invalid-id>` -> DENIED.
12. **Notification Tampering**: Employee marks admin notification `read: true` -> DENIED.
