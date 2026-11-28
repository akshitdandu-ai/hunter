import '@/server/api/routes';
import { dispatch } from '@/server/api/router';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const handle = (req: Request) => dispatch(req);
export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
