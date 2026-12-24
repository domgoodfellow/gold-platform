-- GildOps' homepage stops stating product readiness (owner decision, 2026-12-23: public marketing
-- describes capabilities and outcomes; internal implementation and testing status stay internal).
--
-- 20261123000001 seeded a homepage that ended three product descriptions with "Not yet available
-- to new businesses." and promised, as a trust statement, that every product says whether it is
-- available, in testing or not yet available. The site no longer shows readiness labels, so:
--
--   1. the homepage a new GildOps site starts from drops those three sentences, and its fourth
--      trust statement (the homepage composition draws exactly four) says that what customers see
--      carries the business's own name. Every other word, link and the order are unchanged.
--
-- Commercial availability is unchanged: it stays in the catalogue and the product inventory
-- (apps/web/lib/marketing/content.ts), where it decides whether a product leads to the plans or
-- only to a consultation. An existing published homepage is GildOps' own content, edited in
-- Studio, and is left as it is; no revision is written or changed here.

create or replace function app.default_gold_homepage_sections()
returns jsonb
language sql
immutable
set search_path = ''
as $function$
  select $json$[
    {"kind":"hero","variant":"left","eyebrow":"","heading":"AI, automation and business software, set up around how you work.","body":"Start with one product, such as online booking or workflow automation, or connect several so customers, jobs and invoices share one record. We set each one up with you, and you check it before it goes live.","primaryCta":{"href":"/pricing","label":"Get started"},"secondaryCta":{"href":"/demo","label":"Talk to us"}},
    {"kind":"capabilities","variant":"list","eyebrow":"","heading":"Tools you can use on their own.","body":"No new system to adopt first. Add one where your team loses the most time.","items":[{"title":"Websites and forms","body":"Publish a website and forms in your business's name. Edit a draft, check it, then publish.","href":"/products#websites"},{"title":"Online booking","body":"Customers pick a service and a free time without phoning. Each booking lands on your schedule.","href":"/products#booking"},{"title":"Dialer","body":"Business calls in the browser, with a call list and a record of how each call went.","href":"/dialer"}]},
    {"kind":"capabilities","variant":"list","eyebrow":"","heading":"AI and automation, set up with you.","body":"We agree what it may do and when it hands over to a person. Your team tests it before any customer sees it.","items":[{"title":"Workflow automation","body":"Rules that act when something happens: send an email, update a customer, create or move a job. Every run is recorded.","href":"/products#automation"},{"title":"Business assistant","body":"Ask about your customers, jobs and invoices in plain words, and get answers from records you can already see. It changes nothing unless a person approves.","href":"/products#assistant"},{"title":"AI receptionist","body":"Answers calls to your business number with information you approve, and passes the caller to a person when needed.","href":"/products#ai-receptionist"}]},
    {"kind":"capabilities","variant":"list","eyebrow":"","heading":"Or connect several into one system.","body":"When sales and work share one customer record, nobody types a job in twice or asks a customer to repeat themselves.","items":[{"title":"Sales","body":"Customer records, a pipeline, tasks and email, with each customer’s history in one place.","href":"/sales"},{"title":"Operations","body":"Jobs, scheduling, dispatch, quotes, invoices and payments, from request to paid.","href":"/operations"},{"title":"Customer Service","body":"Calls, email and website conversations in one history, with support cases for anything that needs resolving.","href":"/customer-service"}]},
    {"kind":"process","eyebrow":"","heading":"How a project runs.","items":[{"step":"01","title":"Tell us the job to be done","body":"Bookings taken by hand, follow-ups forgotten, the same customer details typed in twice. We start from the task, not a product list."},{"step":"02","title":"Agree scope and price","body":"What we set up, what connects to the tools you keep, and what is charged for setup, each month and by usage."},{"step":"03","title":"Set up and test","body":"Your team tries it on real work. Anything AI says is reviewed before a customer sees it."},{"step":"04","title":"Go live and adjust","body":"Launch when you are ready, then add or change products as the business changes."}]},
    {"kind":"trust","eyebrow":"","heading":"What you can count on.","items":[{"title":"One product is not a commitment","body":"Using one product does not mean moving the rest of your business into GildOps."},{"title":"You approve AI before it goes live","body":"You decide what an assistant may say and when a person takes over, and you test it first."},{"title":"Costs in writing","body":"Setup, ongoing fees and usage are listed separately in your quote."},{"title":"Your name, not ours","body":"The websites, forms and booking pages your customers see are in your business's name."}]},
    {"kind":"cta","heading":"What would you like to fix first?","body":"Tell us the task, the tools you use now and who does the work. We will tell you which product fits, what setting it up involves and what it costs.","primaryCta":{"href":"/demo","label":"Talk to us"},"secondaryCta":{"href":"/pricing","label":"See plans"}}
  ]$json$::jsonb;
$function$;
