// db.js — the one shared Supabase client + data helpers.
// sync.js (realtime) and the control page both use this single client.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  realtime: { params: { eventsPerSecond: 20 } },
});

// ---- sermons ----
export async function listSermons(){
  const { data, error } = await supabase
    .from("sermons").select("*").order("created_at", { ascending: false });
  if (error) throw error;
  return data || [];
}
export async function saveSermon(s){
  const row = { title: s.title || "Untitled", scripture_ref: s.scripture_ref || "", points: s.points || [] };
  const q = s.id
    ? supabase.from("sermons").update(row).eq("id", s.id).select().single()
    : supabase.from("sermons").insert(row).select().single();
  const { data, error } = await q;
  if (error) throw error;
  return data;
}
export async function deleteSermon(id){
  const { error } = await supabase.from("sermons").delete().eq("id", id);
  if (error) throw error;
}

// ---- giving accounts ----
export async function listGiving(){
  const { data, error } = await supabase
    .from("giving_accounts").select("*")
    .order("position", { ascending: true }).order("created_at", { ascending: true });
  if (error) throw error;
  return data || [];
}
export async function saveGiving(a){
  const row = { label:a.label||"", bank_name:a.bank_name||"", account_name:a.account_name||"",
                account_number:a.account_number||"", position:a.position||0 };
  const q = a.id
    ? supabase.from("giving_accounts").update(row).eq("id", a.id).select().single()
    : supabase.from("giving_accounts").insert(row).select().single();
  const { data, error } = await q;
  if (error) throw error;
  return data;
}
export async function deleteGiving(id){
  const { error } = await supabase.from("giving_accounts").delete().eq("id", id);
  if (error) throw error;
}

// ---- songs ----
export async function listSongs(){
  const { data, error } = await supabase.from("songs").select("*").order("title", { ascending: true });
  if (error) throw error;
  return data || [];
}
export async function saveSong(s){
  const row = { title: s.title || "Untitled", artist: s.artist || "", slides: s.slides || [], tags: s.tags || [] };
  const q = s.id
    ? supabase.from("songs").update(row).eq("id", s.id).select().single()
    : supabase.from("songs").insert(row).select().single();
  const { data, error } = await q;
  if (error) throw error;
  return data;
}
export async function deleteSong(id){
  const { error } = await supabase.from("songs").delete().eq("id", id);
  if (error) throw error;
}
