# คู่มือ CI/CD และปล่อยเวอร์ชันด้วยตัวเอง (Self-Service Guide for Ladykirsah)

สรุปวิธีจัดการและปล่อยอัปเดต **BeeReady** ทั้ง **Web (`beeready.ing`)**, **iOS (App Store / TestFlight)**, **Android (Google Play)** และ **LINE MINI App** ด้วยตัวเองในคลิกเดียว

---

## 1. เว็บและ API (`https://beeready.ing`)

- **Auto Deploy → `dev`:** เมื่อ merge PR เข้า `main` ระบบ GitHub Actions จะรัน `typecheck`, `test`, `build`, `e2e smoke` แล้ว deploy ขึ้น `dev` ให้อัตโนมัติ
- **Promote ขึ้น `staging` → `production` (คลิกเดียว):**
  1. เปิดแท็บ [Actions → Promote (staging -> production)](https://github.com/mygogocash/beeready/actions/workflows/promote.yml)
  2. กด **Run workflow** (เลือก Branch `main`)
  3. ระบบจะ deploy และ smoke test บน `staging` ให้ก่อน จากนั้นหยุดรอการอนุมัติที่ขั้น `production`
  4. กด **Review deployments** → ติ๊ก `production` → **Approve and deploy** *(ทั้ง `@ladykirsah` และ `@KunanonJ` อนุมัติเองได้ทั้งคู่)*

---

## 2. แอป iOS (TestFlight & App Store)

**วิธี A — ผ่าน GitHub Actions (แนะนำ, ไม่ต้องเปิดเครื่อง):**
1. เปิด [Actions → EAS Release](https://github.com/mygogocash/beeready/actions/workflows/eas-release.yml)
2. กด **Run workflow** → เลือก `platform: ios`, `profile: production`, `submit: true`
3. ระบบจะ build บน Expo (`@gogocash/beeready`) และส่งเข้า TestFlight ให้อัตโนมัติด้วย GoGo ASC API Key (`8WYTZ7U68N`)

**วิธี B — ผ่าน Expo GitHub Integration (ไม่ต้องใช้ `EXPO_TOKEN`):**
- Expo เชื่อมกับ repo `mygogocash/beeready` แล้ว (Base directory: `/apps/app`)
- กดสร้าง build ได้โดยตรงที่ [Expo Builds](https://expo.dev/accounts/gogocash/projects/beeready/builds) หรือติด label `eas-build-ios:production` บน PR

> หลัง Apple ประมวลผลเสร็จ (~5 นาที) เปิด [App Store Connect](https://appstoreconnect.apple.com/apps/6849731909/distribution/ios/version/inflight) → เลือก Build ใหม่ → กด **Add for Review** เมื่อทดสอบบน TestFlight ผ่านแล้ว

---

## 3. แอป Android (Google Play)

> **หมายเหตุสำคัญ:** แผนฟรีของ Expo (RAM 15.6 GB) ไม่พอสำหรับ link `@shopify/react-native-skia` บน Android จึงมี 2 ทางเลือก:

- **ทางเลือก 1 (แนะนำตอนนี้ — ฟรี):** รันบนเครื่อง Mac ที่มี Android SDK (เช่น Mac Studio):
  ```sh
  cd apps/app
  eas build --local --platform android --profile production --output ./beeready-prod.aab
  ```
  แล้วอัปโหลด `beeready-prod.aab` ที่ [Google Play Internal testing](https://play.google.com/console/u/1/developers/7809578781158392361/app/4973032729772721663/tracks/internal-testing) (หรือ `eas submit --platform android --path ./beeready-prod.aab` หลังใส่ Play Service Account JSON)
- **ทางเลือก 2 (Cloud 100%):** อัปเกรด Expo org `gogocash` เป็นแผนที่รองรับ `resourceClass: "large"` แล้วเพิ่ม `"resourceClass": "large"` ใน `apps/app/eas.json` จากนั้นใช้ `Actions → EAS Release` ได้ทั้ง `ios` และ `android`

---

## 4. One-Time GitHub Secrets (ตั้งแค่ครั้งเดียว)

| Secret | อยู่ที่ไหน | เอาค่ามาจากไหน |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | [Settings → Environments → `production`](https://github.com/mygogocash/beeready/settings/environments) | Cloudflare Dashboard (`GoGoCash` → API Tokens, สิทธิ์ deploy Worker + D1 prod) |
| `EXPO_TOKEN` | [Settings → Secrets → Actions](https://github.com/mygogocash/beeready/settings/secrets/actions) | [Expo Access Tokens (`gogocash`)](https://expo.dev/accounts/gogocash/settings/access-tokens) |

---

## 5. ลิงก์จัดการระบบทั้งหมด (Admin Consoles)

| ระบบ | ลิงก์ |
|---|---|
| GitHub Repo & Actions | https://github.com/mygogocash/beeready/actions |
| Cloudflare (`GoGoCash`) | https://dash.cloudflare.com/187ab61ed9dbc6e616cb23e6b95aa8f1 |
| Expo (`@gogocash/beeready`) | https://expo.dev/accounts/gogocash/projects/beeready |
| Apple App Store Connect (`6849731909`) | https://appstoreconnect.apple.com/apps/6849731909 |
| Google Play Console (`4973032729772721663`) | https://play.google.com/console/u/1/developers/7809578781158392361/app/4973032729772721663/app-dashboard |
| Play Internal Testing Opt-in | https://play.google.com/apps/internaltest/4701481401150948945 |
| LINE MINI App (`2013293537`) | https://developers.line.biz/console/channel/2013293537/basics |
| LINE OA Manager (`@614mmwyf`) | https://manager.line.biz/account/@614mmwyf |
| Production Web | https://beeready.ing |

สำหรับรายละเอียดการตรวจสอบก่อนกด Submit สาธารณะ ดูเพิ่มเติมที่ [docs/STORE_RELEASE.md](./STORE_RELEASE.md)
