// Uses the same Supabase project and persisted UID login as the tournament pages.
(() => {
  const preview = document.querySelector('meta[name="pkc-local-office"]') &&
    location.hostname === '127.0.0.1';
  let clientPromise;
  function client() {
    if (!clientPromise) {
      clientPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/vendor/supabase-2.119.2.js';
        script.onload = () => resolve(window.supabase.createClient(
          'https://example-project.supabase.invalid',
          'LOCAL_ONLY_PUBLISHABLE_KEY'
        ));
        script.onerror = () => { clientPromise = null; reject(new Error('登录服务加载失败，请刷新重试。')); };
        document.head.append(script);
      });
    }
    return clientPromise;
  }
  window.pkcRalllyMatches = async () => {
    const api = await client();
    const {data, error: authError} = await api.auth.getSession();
    if (authError || !data.session) throw new Error('请先使用官网 UID 登录，再返回比赛约时。');
    const response = await api.rpc('pkc_rallly_matches');
    if (response.error) throw new Error(response.error.message);
    return response.data;
  };
  window.pkcDocumentSchedule = async () => {
    if (preview) {
      const response = await fetch('/__office/schedule');
      if (!response.ok) throw new Error('无法读取本地赛程。');
      return response.json();
    }
    const { data, error } = await (await client()).rpc('get_tournament_schedule');
    if (error) throw new Error(error.message);
    return data;
  };
  window.pkcDocuments = async (action, payload = {}) => {
    if (preview) {
      const response = await fetch('/__office/rpc', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({action, payload})
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message || '操作失败，请重试。');
      return body;
    }
    const api = await client();
    const { data: { session }, error: authError } = await api.auth.getSession();
    if (authError || !session) throw new Error('请先使用官网 UID 登录，再返回文书中心。');
    const [namespace,operation] = action.split(':');
    const { data, error } = await api.rpc(namespace === 'clock' ? 'pkc_case_clock' : namespace === 'discipline' ? 'pkc_discipline' : 'pkc_documents', {
      p_action: operation || action, p_payload: payload
    });
    if (error) throw new Error(error.message);
    return data;
  };
})();
