'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { isLoggedIn, removeToken, authFetch } from '@/lib/authClient';

export default function ComplaintsAdminPage() {
  const router = useRouter();
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('All');
  const [editingId, setEditingId] = useState(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [statusDraft, setStatusDraft] = useState('Resolved');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isLoggedIn()) {
      router.push('/login');
      return;
    }
    loadComplaints();
  }, [router]);

  async function loadComplaints() {
    setLoading(true);
    try {
      const res = await authFetch('/api/complaints');
      const json = await res.json();
      if (json.success) {
        setComplaints(json.data || []);
      } else if (res.status === 401 || res.status === 403) {
        removeToken();
        router.push('/login');
      }
    } catch (e) {
      console.error('Failed to load complaints:', e);
    } finally {
      setLoading(false);
    }
  }

  function startReply(item) {
    setEditingId(item.id);
    setReplyDraft(item.admin_reply || '');
    setStatusDraft(item.status === 'Pending' ? 'Resolved' : item.status || 'Resolved');
  }

  async function handleSaveReply(id) {
    setSaving(true);
    try {
      const res = await authFetch('/api/complaints', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status: statusDraft, admin_reply: replyDraft })
      });
      const json = await res.json();
      if (json.success) {
        setEditingId(null);
        await loadComplaints();
      } else {
        alert(json.error || '保存回复失败');
      }
    } catch (e) {
      alert('请求失败，请检查网络');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id) {
    if (!window.confirm('确定要删除这条投诉/反馈吗？')) return;
    try {
      const res = await authFetch(`/api/complaints?id=${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (json.success) {
        setComplaints(prev => prev.filter(c => c.id !== id));
      } else {
        alert(json.error || '删除失败');
      }
    } catch (e) {
      alert('删除请求失败');
    }
  }

  const filtered = statusFilter === 'All'
    ? complaints
    : complaints.filter(c => (c.status || 'Pending') === statusFilter);

  const pendingCount = complaints.filter(c => (c.status || 'Pending') === 'Pending').length;

  return (
    <div className="min-h-screen bg-slate-50/50 p-6 md:p-8 font-sans text-slate-800">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-slate-200 shadow-xs">
          <div>
            <h1 className="text-2xl font-black text-slate-900">📢 用户投诉与反馈管理</h1>
            <p className="text-sm text-slate-500 mt-1">
              共 {complaints.length} 条记录 · 待处理 <strong className="text-amber-600">{pendingCount}</strong> 条（客户端仅用户本人可见自己的记录与你的回复）
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 border border-slate-200 rounded-lg text-sm font-semibold bg-white"
            >
              <option value="All">全部状态</option>
              <option value="Pending">待处理 (Pending)</option>
              <option value="In Progress">处理中 (In Progress)</option>
              <option value="Resolved">已解决 (Resolved)</option>
            </select>
            <Button variant="outline" onClick={loadComplaints} disabled={loading} className="cursor-pointer">
              {loading ? '刷新中...' : '刷新'}
            </Button>
            <Link href="/">
              <Button variant="outline" className="cursor-pointer">返回首页</Button>
            </Link>
          </div>
        </div>

        <Card className="border-slate-200 shadow-xs">
          <CardHeader>
            <CardTitle className="text-base">所有用户提交的投诉与建议</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {loading && complaints.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-sm">加载中...</div>
            ) : filtered.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-sm">暂无记录</div>
            ) : (
              filtered.map(item => (
                <div key={item.id} className="p-5 rounded-2xl border border-slate-200 bg-white space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-800">{item.author_name || 'Anonymous'}</span>
                      <span className="px-2 py-0.5 text-xs font-bold rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                        {item.category}
                      </span>
                      <span className={`px-2.5 py-0.5 text-xs font-bold rounded-full border ${
                        item.status === 'Resolved'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : item.status === 'In Progress'
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                      }`}>
                        {item.status || 'Pending'}
                      </span>
                      {item.hardware_fingerprint && (
                        <span className="text-[11px] font-mono text-slate-400">
                          设备: {item.hardware_fingerprint.slice(0, 8)}...
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-400">
                        {item.created_at ? new Date(item.created_at).toLocaleString() : ''}
                      </span>
                      <Button size="sm" variant="outline" onClick={() => startReply(item)} className="cursor-pointer">
                        回复 / 更新状态
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => handleDelete(item.id)} className="text-rose-600 hover:bg-rose-50 cursor-pointer">
                        删除
                      </Button>
                    </div>
                  </div>

                  <p className="text-sm text-slate-700 whitespace-pre-wrap bg-slate-50 p-3.5 rounded-xl border border-slate-100">
                    {item.content}
                  </p>

                  {item.admin_reply && editingId !== item.id && (
                    <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3.5 text-sm text-emerald-900">
                      <div className="text-xs font-bold text-emerald-700 mb-1">
                        ✅ 官方回复 {item.replied_at ? `(${new Date(item.replied_at).toLocaleString()})` : ''}
                      </div>
                      <div className="whitespace-pre-wrap">{item.admin_reply}</div>
                    </div>
                  )}

                  {editingId === item.id && (
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                      <div className="flex items-center gap-3">
                        <label className="text-xs font-bold text-slate-600">状态：</label>
                        <select
                          value={statusDraft}
                          onChange={(e) => setStatusDraft(e.target.value)}
                          className="px-3 py-1.5 border border-slate-200 rounded-lg text-xs font-bold bg-white"
                        >
                          <option value="Pending">Pending (待处理)</option>
                          <option value="In Progress">In Progress (处理中)</option>
                          <option value="Resolved">Resolved (已解决)</option>
                        </select>
                      </div>
                      <textarea
                        value={replyDraft}
                        onChange={(e) => setReplyDraft(e.target.value)}
                        rows={3}
                        placeholder="输入给用户的官方回复（用户会在客户端看到）..."
                        className="w-full p-3 border border-slate-200 rounded-xl text-sm bg-white outline-none focus:border-blue-500"
                      />
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={() => setEditingId(null)} className="cursor-pointer">
                          取消
                        </Button>
                        <Button size="sm" onClick={() => handleSaveReply(item.id)} disabled={saving} className="bg-blue-600 hover:bg-blue-700 text-white cursor-pointer">
                          {saving ? '保存中...' : '保存回复'}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
