import { registerAs } from '@nestjs/config';

/** Fork feature: MyAnonamouse downloads through the helper in workers/mam-helper. Its secrets stay with the helper. */
export const mamConfig = registerAs('mam', () => ({ enabled: /^(1|true|yes|on)$/i.test(process.env.MAM_HELPER?.trim() ?? '') }));
