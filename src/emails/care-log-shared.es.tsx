import { CareLogSharedEmail, careLogSharedPreviewProps } from './care-log-shared.js';

// Spanish preview for `pnpm email:dev`.
export default function CareLogSharedEsPreview() {
	return <CareLogSharedEmail locale="es" {...careLogSharedPreviewProps} />;
}
