# Permissions

The matrix below is also data, in `packages/permissions`. A test reads this file and fails
if the two disagree, so change them together. The reasoning is in
[ADR 7](adr/0007-access-control.md).

## How to read it

A cell says **whose** records the role may act on.

| Scope | Whose records |
| --- | --- |
| `self` | The person's own |
| `line` | Their reporting line today: direct and indirect reports. Not themselves |
| `dept` | Employees in a department the HR partner is assigned to, or below it. Not themselves. The department today counts. For someone who has not started yet it is their first one, and for someone who left, their last |
| `company` | Everyone in the same company |
| `all` | Every company |
| `-` | Nobody |

- A person can hold several roles. They get the union of the scopes.
- Everyone with an employee record is an **employee** until they leave, and a **former
  employee** after that. Someone is a **manager** while at least one person reports to them.
  All three are derived, never assigned.
- **HR partner**, **payroll admin**, **company admin** and **system admin** are assigned.
- A former employee has no other role, whatever is assigned to them. They can read their own
  profile, payslips and documents until the account is closed.
- No scope except `all` ever reaches into another company.
- For `org.update`, an HR partner's `dept` means the assigned departments themselves and
  everything below them. Moving a department also needs its old and its new parent, and
  archiving one needs its parent. Positions are shared by the whole company, so changing one
  needs `company`.
- `employee.read_private` covers the birth date, the national ID, the end date and the contact
  details: phone, personal email and address. Reports and exports follow the same rule.
- Colleagues can look up someone's job and manager on any day up to today. What is planned,
  including that one of them is going to end, needs `employee.read_private`, also for pay. The
  person can see it too, so talk to them before you enter it.
- To change a job, an HR partner has to look after the department someone is in and the one
  they are going to.
- `employee.read_national_id` shows the whole number. Someone who has only
  `employee.read_private` sees the last four characters. A copy of an ID card is the exception,
  see [ways around the matrix](#ways-around-the-matrix).
- `contact_details.update` is for people's own contact details. HR changes them with
  `employee.update`. The audit log says which fields changed, and not what was in them.
- Everyone can see which types of leave there are and how much a year of each is. Changing them
  needs `leave_policy.update`. A company admin sets the rules and sees nobody's balance.
- Everyone can see on which days the people they work with directly are away: their manager, the
  others who report to that manager, and their own reports. Which kind of leave it is needs
  `leave.read`, or a request that waits for your decision.
- What someone writes in a request for leave is for them, for HR (`leave.adjust`), and for whoever
  has to decide, as long as it waits for them. `leave.read` is not enough.
- How many minutes a request costs needs `employee.read_private`, because they change when a last
  day or new hours are entered ahead of time. The balance moves with them, and that can be seen
  with `leave.read`.
- Only the person fills in and submits their timesheet, and nobody can do it for them. Someone who
  has to approve one can read it for as long as it waits for them, also without `timesheet.read`.
- `pay_details.update` lets employees choose their pension rate, for periods that have not been
  paid. The levy category is set by a payroll admin, who can also correct both for earlier days.
- `bank_account.read` shows the whole number to payroll admins. The person sees the holder and the
  last four characters of their own, so that nobody can copy it from a session left open.

## Matrix

| Permission | Employee | Former employee | Manager | HR partner | Payroll admin | Company admin | System admin |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `company.read` | company | - | company | company | company | company | all |
| `company.update` | - | - | - | - | - | company | all |
| `company.create` | - | - | - | - | - | - | all |
| `user.read` | - | - | - | - | - | company | all |
| `user.assign_role` | - | - | - | - | - | company | all |
| `org.read` | company | - | company | company | company | company | - |
| `org.update` | - | - | - | dept | - | company | - |
| `employee.read` | company | self | company | company | company | company | - |
| `employee.read_private` | self | self | - | dept | company | company | - |
| `employee.read_national_id` | self | self | - | - | company | - | - |
| `employee.update` | - | - | - | dept | - | company | - |
| `contact_details.update` | self | - | - | - | - | - | - |
| `employee.hire` | - | - | - | dept | - | company | - |
| `employee.terminate` | - | - | - | dept | - | company | - |
| `compensation.read` | self | - | line | dept | company | - | - |
| `compensation.propose` | - | - | line | dept | - | - | - |
| `pay_details.read` | self | - | - | - | company | - | - |
| `pay_details.update` | self | - | - | - | company | - | - |
| `bank_account.read` | self | - | - | - | company | - | - |
| `bank_account.update` | self | - | - | - | company | - | - |
| `checklist.read` | self | - | line | dept | - | company | - |
| `checklist.update` | self | - | line | dept | - | company | - |
| `document.read` | self | self | - | dept | - | company | - |
| `document.upload` | self | - | - | dept | - | company | - |
| `timesheet.read` | self | - | line | dept | company | - | - |
| `timesheet.submit` | self | - | - | - | - | - | - |
| `leave.read` | self | - | line | dept | company | - | - |
| `leave.request` | self | - | - | - | - | - | - |
| `leave.adjust` | - | - | - | dept | - | - | - |
| `leave_policy.update` | - | - | - | - | - | company | - |
| `approval_policy.update` | - | - | - | - | - | company | - |
| `pay_schedule.update` | - | - | - | - | company | - | - |
| `payroll.read` | - | - | - | - | company | - | - |
| `payroll.run` | - | - | - | - | company | - | - |
| `payslip.read` | self | self | - | - | company | - | - |
| `benefit_plan.read` | company | - | company | company | company | company | - |
| `benefit_plan.update` | - | - | - | - | - | company | - |
| `enrolment.read` | self | - | - | dept | company | - | - |
| `enrolment.update` | self | - | - | - | - | - | - |
| `report.headcount` | - | - | line | dept | company | company | - |
| `report.turnover` | - | - | - | dept | - | company | - |
| `report.payroll_cost` | - | - | - | - | company | company | - |
| `audit.read` | - | - | - | - | - | company | all |
| `api_key.manage` | - | - | - | - | - | company | - |
| `integration.manage` | - | - | - | - | company | company | - |

## Before the first day and around the last one

| What | Who can see it |
| --- | --- |
| Someone who has not started yet | People with `employee.read_private` for them, and the manager they are going to have. Everyone else from the first day on. The org chart is about today, so they are in it from the first day for everyone |
| That someone is going to leave | They themself and the others with `employee.read_private`, as soon as it is recorded. Not colleagues, and not their manager, so HR has to tell them |
| That someone has left | Everyone, from the end date on |
| Why someone leaves | People with `employee.terminate` for them. Never the person, also not when they are a company admin |

An account that is made before the first day works at once, with the whole **employee** role. So
the person can fill in their details, and can already see the directory.

The account is closed on the end date. Someone who comes back is hired as a new employee, with a
new account and, for now, another work email address. The old account stays closed, because
opening it would bring back its roles.

Nobody can record or take back their own last day. Otherwise a company admin who was dismissed
could stay.

## Salary visibility

Being able to open someone's profile does not include their pay. These are the only people
who can see what a named employee earns:

| Who | Whose pay | Notes |
| --- | --- | --- |
| The employee | Their own | Full history and payslips |
| A manager | Their reporting line, direct and indirect | Current pay and history, not payslips. Stops the day the person leaves the line |
| An HR partner | Assigned departments and those below | Current pay and history, not payslips |
| A payroll admin | Everyone in the company | Including payslips |
| A company admin | Nobody | Sees payroll cost as totals only |
| A system admin | Nobody | Supports the platform, not the people in it |

Rules that apply everywhere pay appears:

1. **Every place counts.** Lists, search, exports, reports, notifications, approval
   summaries, the public API and logs follow the same rule as the profile page.
2. **Leave it out.** When the caller may not see pay, the field is absent from the response.
   It is not `null`, zero, or hidden by the web app.
3. **Totals can identify people.** A payroll cost total for fewer than five people is shown
   as "fewer than 5" to anyone who could not see those salaries one by one. If only one group
   is hidden, the next smallest is hidden too, so it cannot be found by subtraction.
4. **Being an approver** of a pay change shows the amounts in that request, for as long as
   the step is waiting for them. It opens nothing else.
5. **Never in logs, job payloads, URLs or error messages.**

### Ways around the matrix

A company admin sees nobody's pay, and also manages things that could open it. So:

- **Roles.** Nobody can change their own roles. Every grant of `hr_partner` or
  `payroll_admin` is audited, and the company's payroll admins are notified.
- **Reporting lines.** Nobody can put a person into their own reporting line, unless that
  person is in it already. Someone else with the permission has to do it.
- **Departments.** Nobody can move a department into the ones they look after as an HR
  partner, unless they look after that department already. Nobody can change which departments
  they are assigned to. Both hold for a company admin too. Someone else has to do it.
  Every move is audited.
- **Jobs.** The same goes for moving one person into those departments. For this rule and the
  one about reporting lines, every day of the change counts, also a day in the past or one for
  which something else is planned. Hiring into your own departments is allowed, because nobody
  could see the pay of that person before.
- **Starting pay.** Whoever hires someone enters the first pay, and nobody approves it. A company
  admin can do that too. They know the amount they typed in, and cannot look it up later.
- **API keys.** No scope of the public API returns a named person's pay.
- **Documents.** A document marked as being about pay, such as a contract, also needs
  `compensation.read`, to add it as well as to open it. Without it, the document is not in the
  list either. A contract always has the mark. A company admin alone can therefore neither add
  nor open one. The audit log does tell them that it was added, and by whom. Your own documents
  never need the second permission, so a former employee can still open their contract.
- **Documents that were filed wrongly.** Whoever has `document.upload` for someone can correct the
  kind and the mark, and remove the document. Putting the mark on needs nothing more, because it
  closes the document to people, maybe also to whoever does it. Taking it off needs
  `compensation.read`, because it opens the document to more of them. In your own file you can
  only correct and remove what you added yourself, also as a company admin. Otherwise a contract
  or a warning could disappear. That goes the other way round as well: a signed contract that
  someone uploads themself stays theirs to remove, so HR has to add what HR has to keep. The audit
  log keeps who did it, and which kind of document it was.
- **Copies of ID cards.** An `id_check` shows the whole national ID to everyone who has
  `document.read` for that person, so also to HR partners and company admins. Someone has to
  look at the card, and they are the ones who do.
- **Who looked.** When someone opens a document about pay or a copy of an ID card, or reads a whole
  bank account number, and it is not their own, that is in the audit log. For a document it counts
  how it is filed at that moment. When someone changes that, it is in the log too, as
  `document.corrected`, with what it was before. So to find out who saw a card, look at both.
- **Levy category.** A payroll admin cannot change their own pay details, except for the pension
  rate that everyone chooses for themselves. Someone else with the permission has to do it.
- **Bank accounts.** A payroll admin can change anyone's. Every change is in the audit log and is
  announced, without the number, so that the person can be told, see
  [notifications](#notifications).
- **Audit log.** It records that pay changed and who changed it, never the amount. The same goes
  for pay details and bank accounts: it has the names of the fields and not what is in them.

## Checklists

`checklist.update` says whose checklists you may change. Each task also says who has to do it:

| A task for | Can be ticked off, and opened again, by |
| --- | --- |
| The employee | Everyone with `checklist.update` for them |
| Their manager | The same people, but not the employee |
| HR or IT | People who have `employee.update` for them too, but not the employee |

So nobody can say about themself that someone else has done their part, also not a company admin.
There is no role for IT. HR ticks those tasks off when IT says that they are done.

An offboarding checklist also needs `employee.read_private`, because it says that someone is
going to leave. Managers do not have that. For them it is as if the checklist is not there.

Whoever can see a checklist sees all of its tasks, so do not put anything in a title that the
person should not read. Company admins also see the title in the audit log once a task is ticked
off.

Whatever lets a company write its own template has to refuse tasks that the person they are for
could not tick off:

- for the manager before the first day, because the reporting line starts on that day
- for the manager when someone leaves
- for the employee from the end date on, because a former employee cannot change a checklist

## Approvals

Deciding on a request is not in the matrix, because it does not come from a role. Only the
person a step is assigned to, or their active delegate, may decide it. **Nobody decides on
their own request**, whatever their role, including through a delegation. A request is
someone's own if they made it or if it is about them.

A step names a kind of approver, and it is given to one person of that kind when its turn
comes. Nobody is asked twice for the same request, so two steps are always two people. If
nobody of that kind is left, the step goes to the nearest manager above the employee, and then
to a company admin. If there is none either, the request cannot be sent or move on, and
whoever tries gets an error.

A payroll run is stricter. It always needs a second payroll admin, who still needs the role on
the day they decide. Only another payroll admin can stand in for them, and not the one who
asked for the approval. So a company with two payroll admins needs a third one while one of
them is away: a run has no time limit unless the company sets one, and sending it again gives
it to the same person. For everything else, a step stays with the person who was asked, even if
their role or their team changes before they decide. Someone who has left can no longer decide
at all.

Anyone can let a colleague decide in their place, for a range of days and for all requests or
one kind. The delegate sees what the approver would see, including the amounts in a pay change
that waits, and only for as long as it does. This does not open their own requests to them.
They cannot pass it on, and it ends when the person who gave it leaves. A decision records both
people, and so does the audit log when a delegation is made or ended.

A policy can give a step a number of working hours. If nobody has decided by then, the step
goes to the nearest manager above the assignee, or else to a company admin, once. The new
assignee sees what the first one saw, so the default chain for pay changes has no such limit.

Approvers can leave a comment. The requester sees it, and so does whoever has to decide next.
An approver who is done sees only their own, because a comment may say something about pay.

Reading an approval policy needs `approval_policy.update` too. A company admin decides who
approves, so they can give themselves a step in pay changes and see the amounts in the ones
that wait for them. Every change to a policy is in the audit log.

## Notifications

A notification stays with someone after they lose the right to look the thing up, and nobody can
take an email back. So being told is a kind of access too. These are the only things that we tell
people about:

| What happened | Who is told | What they read |
| --- | --- | --- |
| A request waits for a decision | Whoever can decide on it at that moment: the person it was given to, and everyone who stands in for them. Not when it is their own request, or when they agreed to an earlier step | The summary of the request. For a pay change only that there is one |
| A request is approved or rejected | Whoever made it | The same summary, and what came out. Not the comment |
| Someone is hired | The manager they are going to have, and the HR partners of their department | The name and the first day |
| A payroll run is finalised | The payroll admins | That it is |
| Someone becomes an HR partner or a payroll admin, or an HR partner gets another department | The payroll admins. They can turn off the email, but not the notification in the app | Who gave what to whom |
| Someone's bank account is changed | That person, whoever changed it, also when it was them. Nobody can turn this off, in the app or by email, because it is how people notice a theft | When it was changed, and to tell payroll and HR at once if it was not them |

- **What we never write.** An amount, a reason for leave or for leaving, the kind of leave, a
  comment, whose pay is about to change, or a bank account number, not even the end of it.
- **What nobody is told about.** That someone is going to leave, or stays after all, because HR has
  to talk to people first. The checklist for it is in the app, for those who may see it. We do
  not tell someone that their own pay changes either.
- **People who have left** are not told anything any more, and see none of the old ones. Neither
  is anyone without an account. So nobody hears it when a payroll admin changes the bank account
  for the last pay of someone who has left. It is in the audit log only.
- **A link that lets someone in**, for example to set a password, never goes into a notification,
  an event or a log. See [who depends on whom](domain-map.md#who-depends-on-whom).

If you want to tell people about something else, add it to the table first.
