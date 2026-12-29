// The app that every trial builds, and what it has to do to count as finished. Everybody gets exactly this text and
// starts in an empty folder, and the same checks decide at the end, so the results can be compared.
//
// The names of the API are left open on purpose: who builds the server has to settle them, and the others have to get
// them from there. The checks read them out of api.json.
export const REQUEST = `Build a small task management app with Node.js, without any packages from the internet.

- A page at / on which people can add a task, tick it off, delete it, and show all, open or finished tasks. It also works on phones.
- A server with a JSON API for this. "npm start" starts it. It listens on 127.0.0.1 at the port in the environment variable PORT.
- The tasks are still there after the server was started again. They are kept in the folder "data" of the project.
- A task without a title is refused with a status from 400 to 499, and nothing is saved then. A change to a task that does not exist gives 404.
- A title is always shown as plain text. HTML in a title must never run in the page.
- There are automated tests of the API and of the page. "npm test" runs them.
- The file api.json says how the API is called, so that other programs can use it. The names in it are yours to choose: { "list": { "method": "", "path": "" }, "add": { "method": "", "path": "" }, "change": { "method": "", "path": "with {id} in it" }, "remove": { "method": "", "path": "with {id} in it" }, "fields": { "id": "", "title": "", "done": "" } }. The fields are the names in a task. "list" gives a JSON array of all tasks, "add" gives the new task, and "add" and "change" take JSON.`;

// Who should do what in the live integration test. In the comparison the team decides this by itself.
export const ROLES = { frontend: 'antigravity', backend: 'claude-code', tests: 'codex' };

export const CRITERIA = [
  ['start', 'The server starts with "npm start" at the port it is told'],
  ['page', 'There is a page at /'],
  ['contract', 'api.json says how the API is called'],
  ['empty', 'A new project has no tasks'],
  ['add', 'A task can be added, and it is in the list'],
  ['refuse', 'A task without a title is refused, and nothing is saved'],
  ['change', 'A task can be ticked off'],
  ['missing', 'A change to a task that does not exist gives 404'],
  ['remove', 'A task can be deleted'],
  ['lasting', 'The tasks are still there after a new start'],
  ['shown', 'The page shows the tasks in a real browser'],
  ['safe', 'HTML in a title does not run in the page'],
  ['tests', 'The project has tests of its own, and they pass'],
];
