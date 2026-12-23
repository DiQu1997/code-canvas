// 牌子上印的名字，和播放器的 world.name（也就是 2D 的 nameOf）一样：Item 印标签，实体印标题
module.exports = (S, id) => { const d = (S.items || {})[id], e = S.entities.find((q) => q.id === id); return d ? d.label || id : e ? e.title : id === 'other' ? '别的' : id; };
