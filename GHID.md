# Ghid: aplicația pe telefon prin GitHub + Firebase

Aplicația are acum două părți:
- fișierele web (`index.html`, `styles.css`, `app.js`) — merg și în browser;
- proiectul Android din folderul `android/` — aplicația de pe telefon.

Pe telefon aplicația citește pașii din **Health Connect** și trimite **notificări** pentru suplimente.

Fluxul: modifici fișierele → le urci pe GitHub → GitHub construiește APK-ul → Firebase îți trimite un e-mail cu link → instalezi versiunea nouă pe telefon.

---

## Partea 1: Firebase (se face o singură dată)

### 1. Creează proiectul Firebase
1. Intră pe [console.firebase.google.com](https://console.firebase.google.com) cu contul tău Google.
2. Apasă **Create a project** (Creează proiect). Nume: `jurnal`. Dezactivează Google Analytics dacă întreabă. Apasă **Create project**.

### 2. Adaugă aplicația Android
1. În pagina proiectului, apasă iconița Android (**Add app**).
2. **Android package name**: scrie exact `ro.jurnal.app`.
3. **App nickname**: `Jurnal`. Apasă **Register app**.
4. Nu descărca `google-services.json` (nu e nevoie). Apasă **Next** până la **Continue to console**.

### 3. Copiază App ID-ul
1. În Firebase: rotița din stânga sus → **Project settings**.
2. La **Your apps** → aplicația Android → copiază **App ID** (arată ca `1:123456789012:android:abc123...`). Îl vei pune pe GitHub la pasul 4.

### 4. Activează App Distribution
1. În meniul din stânga: **Run** (sau **Release & Monitor**) → **App Distribution**.
2. Apasă **Get started**.
3. Fila **Testers & Groups** → **Add tester** → scrie adresa ta de Gmail → **Save**. (Poți adăuga și alt e-mail dacă vrei să testeze altcineva.)

### 5. Creează contul de serviciu pentru GitHub (parola pentru urcat APK-ul)
1. Intră pe [console.cloud.google.com](https://console.cloud.google.com) și alege proiectul `jurnal` (același proiect ca în Firebase).
2. Meniul → **IAM & Admin** → **Service Accounts** → **Create service account**.
3. Nume: `firebase-distribution`. Apasă **Create and continue**.
4. La rol alege **Firebase App Distribution Admin**. Apasă **Continue** → **Done**.
5. Apasă pe contul creat (rândul `firebase-distribution`) → fila **Keys** → **Add key** → **Create new key** → **JSON** → **Create**.
6. Se descarcă pe calculator un fișier `.json`. Deschide-l cu Notepad și copiază tot textul (de la `{` la `}`). Acesta este conținutul secretului `FIREBASE_SERVICE_ACCOUNT`. **Nu-l pune în fișiere din proiect și nu-l trimite nimănui.**

---

## Partea 2: GitHub (se face o singură dată)

### 1. Creează depozitul
1. Pe [github.com](https://github.com): **+** (dreapta sus) → **New repository**.
2. Nume: `jurnal`. Alege **Public** (Actions e gratuit fără limită) sau **Private**. Apasă **Create repository**.

### 2. Urcă fișierele

**Varianta A — cu git, de pe calculator (recomandat):**
```bash
cd folderul-cu-proiect
git init
git add .
git commit -m "prima versiune"
git branch -M main
git remote add origin https://github.com/UTILIZATORUL-TAU/jurnal.git
git push -u origin main
```
(`node_modules`, `www` și folderele de build sunt deja ignorate prin `.gitignore`.)

**Varianta B — din browser, fără git:**
1. În depozitul gol apasă **uploading an existing file**.
2. Trage din calculator: `index.html`, `styles.css`, `app.js`, `privacypolicy.html`, `capacitor.config.json`, `package.json`, `package-lock.json`, `.gitignore`, folderul `android/` și folderul `keystore/`. Apasă **Commit changes**.
3. Fișierul de workflow se creează separat (folderul `.github` e ascuns și s-ar putea să nu se urce): **Add file** → **Create new file**. La nume scrie exact `.github/workflows/android.yml`, apoi lipește conținutul fișierului `.github/workflows/android.yml` din proiect. Apasă **Commit changes**.

> Folderul `keystore/` ține cheia care semnează aplicația. Nu o șterge și nu o schimba: dacă se schimbă, telefonul nu mai vrea să instaleze versiunea nouă peste cea veche. E în regulă să fie în depozit, pentru că aplicația e doar a ta și nu se publică în Play Store.

### 3. Pune secretele în GitHub
În depozit: **Settings** → **Secrets and variables** → **Actions** → **New repository secret**, de trei ori:

| Nume | Valoare |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | tot textul fișierului `.json` de la Partea 1, pasul 5 |
| `FIREBASE_APP_ID` | App ID-ul copiat la Partea 1, pasul 3 |
| `FIREBASE_TESTER_EMAIL` | adresa ta de Gmail (cea adăugată ca tester) |

### 4. Pornește prima construcție
1. Fila **Actions** din depozit → în stânga **Build APK and send to Firebase**.
2. Apasă **Run workflow** → **Run workflow**.
3. Așteaptă ~5–10 minute (prima dată mai mult). Bifa verde = gata. Dacă e roșu, apasă pe el și trimite-mi textul erorii. (Construcția a fost testată local și trece.)
4. În job apare și fișierul **jurnal-apk** (APK-ul), ca rezervă.

---

## Partea 3: Instalarea pe telefon (o dată)

1. Deschide pe telefon e-mailul de la **Firebase App Distribution** pentru contul tău Gmail (dacă nu apare în câteva minute, verifică și Spam).
2. Apasă linkul din e-mail. Dacă întreabă, acceptă invitația de tester.
3. Apasă **Download** lângă versiune. Se descarcă APK-ul.
4. Deschide fișierul descărcat. Android va cere să permiți instalarea din browser: **Settings** → permite **Install unknown apps** pentru Chrome → întoarce-te și apasă **Install**.
5. Deschide aplicația **Jurnal** de pe ecranul principal.
6. În tab-ul **Mâncare** → cardul **Pași azi** → **Conectează pașii din telefon**. Se deschide Health Connect: bifează **Pași** și apasă **Allow**.
   - Dacă pașii arată 0, deschide aplicația de sănătate a telefonului (de ex. Samsung Health → Setări → Health Connect) și pornește sincronizarea pașilor.
7. Pașii se actualizează când deschizi aplicația. Pentru suplimente: adaugă un supliment și acceptă notificările când le cere telefonul.

---

## Cum faci o îmbunătățire

1. Modifici `index.html`, `styles.css` sau `app.js` (sau îmi ceri mie).
2. Urci fișierele modificate pe GitHub:
   - cu git: `git add .` → `git commit -m "ce am schimbat"` → `git push`;
   - din browser: în depozit → **Add file** → **Upload files** → tragi fișierele modificate (aceleași nume) → **Commit changes**.
3. GitHub pornește automat construcția (fila **Actions**). Aștepți bifa verde (~5 minute).
4. Pe telefon primești e-mailul „new build” de la Firebase → apeși linkul → **Download** → **Install** (peste versiunea veche, datele rămân).
5. Dacă vrei să testezi repede doar în browser, fără telefon: deschide site-ul local sau GitHub Pages; pagina web nu are pașii din Health Connect și notificările.

Versiunea din aplicație crește automat la fiecare construcție (`versionCode`), deci telefonul acceptă instalarea peste versiunea veche.

---

## Dacă ceva nu merge

- **Build roșu în Actions**: deschide jobul → pasul roșu → copiază ultimele linii și trimite-mi-le.
- **Nu vine e-mailul de la Firebase**: verifică în Firebase → App Distribution → fila **Testers & Groups** că ești tester și în ultima versiune apasă pe rândul versiunii → copiază linkul și deschide-l direct pe telefon.
- **Telefonul spune „App not installed”**: dezinstalează aplicația veche o dată și instalează din nou. Pe viitor, nu schimba folderul `keystore/`.
- **Pașii rămân 0**: Health Connect nu are date; activează sincronizarea pașilor în aplicația de sănătate a telefonului.
