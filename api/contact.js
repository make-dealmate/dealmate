import { handleContact } from '../server/contact.mjs';

export default { fetch: request => handleContact(request) };
