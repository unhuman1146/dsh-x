// Original vector artwork. The same dog appears at sidebar, avatar and call sizes.
export function createDogArt(h){
  const shapes={
    back:'M15 5l-7 7 7 7',next:'m9 5 7 7-7 7',down:'m6 9 6 6 6-6',close:'M6 6l12 12M18 6 6 18',
    send:'M12 20V4m-7 7 7-7 7 7',stop:'M6 6h12v12H6z',
    cloud:'M7 18h11a4.5 4.5 0 0 0 .5-9A6.5 6.5 0 0 0 6 8a5 5 0 0 0 1 10z',
    desktop:'M5 4h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M8 21h8m-4-4v4',
    link:'M10 14l4-4m-6 2-2 2a4.25 4.25 0 0 0 6 6l4-4a4.25 4.25 0 0 0 0-6m0 2 2-2a4.25 4.25 0 0 0-6-6L8 8a4.25 4.25 0 0 0 0 6',
    activity:'M3 12h4l3-8 4 16 3-8h4',clock:'M4 5v5h5m-5 0a8.5 8.5 0 1 1 .6 6M12 7v5l3 2',
    voice:'M4 10v4M8 6v12M12 3v18m4-14v10m4-8v6',mic:'M9 6a3 3 0 1 1 6 0v6a3 3 0 1 1-6 0ZM5 11v1a7 7 0 0 0 14 0v-1m-7 8v3',
    mute:'M3 3l18 18M9 5a3 3 0 0 1 6 1v5M9 9v3a3 3 0 0 0 4.5 2.6M5 11v1a7 7 0 0 0 12 5m2-6v1m-7 7v3',
    phone:'M3 16c-2 0-2-4 0-6 4-4 14-4 18 0 2 2 2 6 0 6h-3c-2 0-1-3-3-3.5a11 11 0 0 0-6 0C7 13 8 16 6 16z',
    plus:'M5 12h14m-7-7v14',check:'m5 12 5 5L20 7',copy:'M8 8h12v13H8zM4 15V4h11',
    code:'m7 7-5 5 5 5M17 7l5 5-5 5M14 4l-4 16',open:'M13 4h7v7m0-7-9 9m-2-8H5q-1 0-1 1v13q0 1 1 1h13q1 0 1-1v-4',
    memory:'M6 3h12a1 1 0 0 1 1 1v17l-7-5-7 5V4a1 1 0 0 1 1-1z',
    refresh:'M20 6v5h-5M4 18v-5h5M20 10a8 8 0 0 0-15-2m-1 6a8 8 0 0 0 15 2',
    gear:'M4 7h6m4 0h6M4 17h11m4 0h1M10 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m5 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
    paw:'M5 10c-3-1-3-5-1-5s4 3 3 4q-.7 1.6-2 1zm5-3c-2 0-3-5-1-5s3 4 1 5zm4 0c-2-1-1-5 1-5s1 5-1 5zm5 3c3-1 3-5 1-5s-4 3-3 4q.7 1.6 2 1zM4 17q0-2 4-5a5 5 0 0 1 8 0q4 3 4 5 0 5-5 3a8 8 0 0 0-6 0q-5 2-5-3z',
    scroll:'M12 4v16m-7-7 7 7 7-7',
  }
  const path=(d,fill,props)=>h('path',{d,fill,...props})
  const dot=(cx,cy,r,fill)=>h('circle',{cx,cy,r,fill})
  function icon(name,size=18){
    const props={width:size,height:size,viewBox:'0 0 24 24','aria-hidden':true}
    if(name==='wechat')return h('svg',props,
      path('M2 10c0-4 4-7 8-7 4 0 7 2 8 5-6-1-10 3-9 9l-3-1-3 2 1-4a6 6 0 0 1-2-4Z','#08ba65'),
      path('M10 15c0-4 3-6 7-6 4 0 6.5 3 6 6a6 6 0 0 1-2 4l.8 3-3-1.7C14 21 10 19 10 15Z','#08ba65'),
      dot(7,8,1,'white'),dot(12,8,1,'white'),dot(14.5,14,.9,'white'),dot(19,14,.9,'white'))
    if(name==='qq'||name==='onebot')return h('svg',props,
      path('M6 10C6 0 18 0 18 10c3 5 4 10 1 8l-1-1c-1 6-11 6-12 0l-1 1c-3 2-2-3 1-8Z','#232735'),
      path('M8 12C8 9 16 9 16 12Q18 20 12 20T8 12Z','white'),dot(10,7,1.1,'white'),dot(14,7,1.1,'white'),
      path('M9 9q3-2 6 0-3 2-6 0M5 21q0-3 5-1v2zm14 0q0-3-5-1v2z','#ffbd39'),
      path('M6 11Q12 13 18 11v2q-5 2-10 1v2H6Z',name==='qq'?'#3088fc':'#fc4f53'))
    return h('svg',{...props,fill:'none',stroke:'currentColor',strokeWidth:name==='voice'?2.3:1.75,strokeLinecap:'round',strokeLinejoin:'round'},
      path(shapes[name],['phone','stop'].includes(name)?'currentColor':'none'))
  }
  function Dog({avatar='honey',size=36,large=false}){
    const [coat,ear,mask]=({honey:['#ffc066','#8a492a','#fff3d9'],snow:['#e5e8f1','#36384c','#fff'],ink:['#666b88','#292b40','#f5e6cc']})[avatar]||['#ffc066','#8a492a','#fff3d9']
    const dark='#302828'
    const eyes=avatar==='ink'?'#171420':dark
    return h('svg',{width:size,height:size,viewBox:large?'0 0 160 160':'15 19 130 118',className:'dog-art','aria-hidden':true},
      large&&h('ellipse',{cx:80,cy:148,rx:53,ry:5,fill:'currentColor',opacity:'.08'}),
      large&&h('g',{className:'dog-tail'},path('M104 124q22 5 30-11c7-14 18-8 15 4-3 18-23 25-42 21Z',coat),path('M129 120q4-5 6-10c7-12 18-3 13 10l-4 7Z',mask)),
      large&&path('M45 144q-2-57 35-61t36 61Z',ear),
      large&&path('M59 144q-1-39 20-39t22 39Z',mask),
      large&&path('M43 109q35 17 74 0l-2 13q-37 14-70 0Z','#586bfc'),
      large&&dot(80,131,6,'#ffb31e'),
      h('g',{className:large?'dog-face':undefined},
        path('M33 75C25 67 18 38 24 26c6-11 31 0 48 12Zm94 0c8-8 15-37 9-49-6-11-31 0-48 12Z',ear),
        path('M39 65Q26 43 32 32q4-4 27 11Zm82 0q13-22 7-33-4-4-27 11Z','#ea9072'),
        path('M80 31c37 0 58 27 58 56 0 26-24 41-58 41S22 113 22 87c0-29 21-56 58-56Z',coat),
        path('M22 87q9 36 58 36t58-36c0 26-24 42-58 42S22 113 22 87Z','#2a130f16'),
        path('M80 76c-13 0-15 15-29 16q-17 0-27-11c-1 28 20 45 56 45s57-17 56-45q-10 11-27 11C95 91 93 76 80 76Z',mask),
        h('g',{className:large?'dog-eyes':undefined},dot(54,75,6,eyes),dot(106,75,6,eyes),dot(56,73,1.8,'white'),dot(108,73,1.8,'white')),
        path('M46 59q5-6 12-3m44 0q7-3 12 3','none',{stroke:mask,strokeWidth:5,strokeLinecap:'round'}),
        path('M72 100q1 16 8 16t8-16Z','#f47d7a'),
        path('M80 94v5q-10 9-15-1m15 1q10 9 15-1','none',{stroke:dark,strokeWidth:3,strokeLinecap:'round'}),
        path('M71 87q0-5 9-5t9 5q0 5-9 8-9-3-9-8Z',dark)),
      large&&path('M38 143q0-12 13-12t14 12q0 5-13 5t-14-5Zm57 0q1-12 14-12t13 12q0 5-14 5t-13-5Z',mask,{stroke:coat,strokeWidth:2}))
  }
  return {Dog,icon}
}
