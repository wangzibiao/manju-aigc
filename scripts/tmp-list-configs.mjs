import postgres from "postgres";

const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
const rows = await sql`
  select id, name, provider, model, base_url as endpoint, status,
         config->>'scene' as scene,
         config->>'protocol' as protocol,
         config->'params' as params,
         (api_key <> '') as has_key,
         length(api_key) as key_len
  from api_configs
  order by id
`;
console.log(JSON.stringify(rows, null, 2));
await sql.end();
