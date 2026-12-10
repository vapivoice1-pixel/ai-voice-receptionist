import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

export const SUPABASE_URL =
  process.env.EXPO_PUBLIC_SUPABASE_URL ?? 'https://mwirzvkhqyjzamvnqxah.supabase.co';
export const SUPABASE_ANON_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im13aXJ6dmtocXlqemFtdm5xeGFoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY4NDQ5ODIsImV4cCI6MjExMjQyMDk4Mn0.5XGMravhWSHaZuNvqsNB2lHSTr5AFS9zy7B7m6KYQ58';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
  global: {
    headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' },
  },
});
