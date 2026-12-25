import { KruPage } from '@/components/kru/page';
import { LegalDoc, PRIVACY_SECTIONS, PRIVACY_UPDATED } from '@/components/kru/legal';

/** นโยบายความเป็นส่วนตัว (PDPA privacy notice, draft): open without signing in. */
export default function Privacy() {
  return (
    <KruPage auth="public" ssr testID="kru-privacy">
      <LegalDoc
        testID="privacy-doc"
        title="นโยบายความเป็นส่วนตัว"
        intro="BeeReady เก็บข้อมูลเท่าที่จำเป็นเพื่อช่วยคุณเตรียมสอบ หน้านี้อธิบายว่าเราเก็บอะไร ใช้ทำอะไร เก็บนานเท่าไร และคุณมีสิทธิอะไรบ้างตามพระราชบัญญัติคุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562"
        updated={PRIVACY_UPDATED}
        sections={PRIVACY_SECTIONS}
      />
    </KruPage>
  );
}
