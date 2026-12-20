import { KruPage } from '@/components/kru/page';
import { LegalDoc, TERMS_SECTIONS } from '@/components/kru/legal';

/** เงื่อนไขการใช้งาน (terms of use, draft): open without signing in. */
export default function Terms() {
  return (
    <KruPage auth="public" ssr testID="kru-terms">
      <LegalDoc testID="terms-doc" title="เงื่อนไขการใช้งาน" intro="ข้อตกลงระหว่างคุณกับ BeeReady ในการใช้บริการเตรียมสอบครูผู้ช่วย อ่านสั้น ๆ ได้ในไม่กี่นาที" sections={TERMS_SECTIONS} />
    </KruPage>
  );
}
