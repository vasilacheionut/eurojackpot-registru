# Security Spec — Eurojackpot Registru (`firestore.rules`)

## 1. Invarianți de date
1. **Unicitate & ID ISO**: Fiecare document din `/draws/{drawId}` are ID strict în format `YYYY-MM-DD` care corespunde exact cu `data.date` (`DD.MM.YYYY`) și `data.year`.
2. **Validitate numerică strictă**:
   - `mainNumbers`: exact 5 numere întregi între `1` și `50`, strict crescătoare (`a < b < c < d < e`, deci automat unice).
   - `euroNumbers`: exact 2 numere întregi între `1` și `12`, strict crescătoare (`x < y`, deci automat unice).
3. **Origine controlată**: `source` poate fi doar `"auto"`, `"manual"` sau `"import"`.
4. **Integritate temporală**: `updatedAt` trebuie să fie egal cu `request.time` la creare și actualizare.
5. **Control acces**:
   - Citire publică (`get`, `list`) permisă pe `/draws/{drawId}` pentru aplicația principală și `GET /api/draws.json` / `GET /api/years-dates.json`.
   - Scriere (`create`, `update`, `delete`) pe `/draws/{drawId}` permisă exclusiv contului unic verificat `writecenter.info@gmail.com` (`email_verified == true`).
   - `/admins/{adminId}` este blocat complet (`allow read, write: if false;`) — nicio altă adresă nu poate primi rol de admin prin baza de date.
6. **Fără câmpuri ascunse (shadow fields)**: `hasAll(...)` + `hasOnly(...)` pe toate documentele.

## 2. Cele 12 payload-uri ostile („Dirty Dozen”) — toate trebuie să primească `PERMISSION_DENIED`
1. Creare `/draws/2026-12-25` fără autentificare.
2. Creare `/draws/2026-12-25` ca utilizator autentificat care nu este `writecenter.info@gmail.com`.
3. Spoof admin email: `email == "writecenter.info@gmail.com"`, dar `email_verified == false`.
4. ID invalid `/draws/25-12-2026` sau `/draws/../../../../etc/passwd` sau ID > 10 caractere.
5. Shadow field injection: includere `"isAdmin": true` sau `"extra": "x"` în `/draws/2026-12-25`.
6. Value poisoning pe `mainNumbers`: 4 sau 6 numere, sau număr `0` / `51`, sau string în loc de `int`.
7. Duplicate în `mainNumbers` / `euroNumbers`: `[8, 8, 34, 44, 49]` sau `[2, 2]`.
8. Numere nesortate: `[29, 8, 34, 44, 49]` sau `[6, 2]`.
9. Inconcordanță dată/ID: `drawId = "2026-12-25"`, dar `date = "22.12.2026"` sau `year = 2025`.
10. Timestamp client falsificat: `updatedAt = "2026-12-25T00:00:00Z"` în loc de `request.time`.
11. `source` nepermis: `"source": "scraper_hacked"`.
12. Escaladare privilegii: orice utilizator încearcă să citească sau să scrie în `/admins/{uid}` (`allow read, write: if false;`).
