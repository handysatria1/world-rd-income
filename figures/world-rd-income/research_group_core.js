'use strict';
const ResearchGroups=(()=>{
  const finite=v=>typeof v==='number'&&Number.isFinite(v);
  const pairedLayouts=['economies','industries','history'];
  function groups(all,sector){return all.filter(g=>sector==='all'||g.sector===sector);}
  function measures(mode){return ['gva','berd'].map(prefix=>({prefix,key:prefix+(mode==='share'?'_share_percent':'_assigned_usd'),factor:mode==='share'?1:1e9,label:prefix==='gva'?'GVA':'Assigned BERD',color:prefix==='gva'?'#167d9a':'#d37132'}));}
  function usable(rows,selectedGroups,mode){return rows?.some(r=>selectedGroups.some(g=>g.id===r.group_id)&&measures(mode).every(m=>finite(r[m.key])))??false;}
  function select(byKey,ids,mode,accept){
    const years=[...new Set([...byKey.values()].map(rows=>rows[0]?.year).filter(finite))].sort((a,b)=>b-a);
    const common=mode==='common'?years.find(y=>ids.length&&ids.every(iso=>accept(byKey.get(iso+'/'+y)))):null;
    return ids.map(iso=>{const year=mode==='latest'?years.find(y=>accept(byKey.get(iso+'/'+y))):mode==='common'?common:Number(mode);return {iso,year:year??null,rows:byKey.get(iso+'/'+year)||[]};});
  }
  function pairedSelect(byKey,ids,mode,selectedGroups,measure){
    if(mode!=='latest')return select(byKey,ids,mode,rows=>usable(rows,selectedGroups,measure)).map(a=>({...a,gvaYear:a.year,berdYear:a.year,rows:a.rows.map(r=>({...r,gva_year:r.year,berd_year:r.year,employment_year:r.year}))}));
    return ids.map(iso=>{
      const picks=Object.fromEntries(measures(measure).map(m=>[m.prefix,select(byKey,[iso],'latest',rows=>rows?.some(r=>selectedGroups.some(g=>g.id===r.group_id)&&finite(r[m.key])))[0]]));
      const gvaYear=picks.gva.year,berdYear=picks.berd.year,year=gvaYear===berdYear?gvaYear:null;
      const rows=selectedGroups.map(g=>{
        const gva=picks.gva.rows.find(r=>r.group_id===g.id),berd=picks.berd.rows.find(r=>r.group_id===g.id),base=gva||berd;
        if(!base)return null;
        const row=Object.fromEntries(Object.keys(base).map(k=>[k,null]));
        for(const k of ['iso3','economy','group_id','research_group','sector'])row[k]=base[k];
        row.year=year;row.gva_year=gvaYear;row.berd_year=berdYear;row.employment_year=null;row.details={};
        for(const [prefix,original]of [['gva',gva],['berd',berd]]){
          for(const [k,v]of Object.entries(original||{}))if(k.startsWith(prefix+'_'))row[k]=v;
          row.details[prefix.toUpperCase()]=original?.details?.[prefix.toUpperCase()]||{expression:'{}',missing:'No usable source year',note:'No observation.'};
        }
        // Paired display rows never carry ratios or economic context from a different year.
        for(const k of ['berd_percent_gva','berd_usd_per_worker','gva_usd_per_worker'])row[k]=null;
        row.join_rule='Independent latest GVA and BERD years; ratios and cross-metric context withheld';
        return row;
      }).filter(Boolean);
      return {iso,year,gvaYear,berdYear,rows};
    });
  }
  // R&D as an average over a window of years ending in the GVA year (e.g. GVA 2023 with R&D averaged over 2019-2023).
  // Each industry group averages the years in the window that have a usable BERD observation, so gaps in R&D reporting
  // do not leave the group empty. Ratios and cross-metric context stay withheld because the inputs cover different years.
  // If a group has no R&D in the window, the nearest later R&D year (up to `ahead` years after the GVA year) is used instead
  // and flagged, e.g. Singapore GVA 2022 with R&D 2023.
  function averagedSelect(byKey,ids,mode,selectedGroups,measure,span=5,ahead=2){
    const [gm,bm]=measures(measure);
    const hasGva=rows=>rows?.some(r=>selectedGroups.some(g=>g.id===r.group_id)&&finite(r[gm.key]));
    const berdIn=(iso,year)=>{for(let y=year-span+1;y<=year+ahead;y++){if(byKey.get(iso+'/'+y)?.some(r=>selectedGroups.some(g=>g.id===r.group_id)&&finite(r[bm.key])))return true;}return false;};
    const accept=iso=>year=>hasGva(byKey.get(iso+'/'+year))&&berdIn(iso,year);
    const years=[...new Set([...byKey.keys()].map(k=>Number(k.split('/')[1])).filter(finite))].sort((a,b)=>b-a);
    const common=mode==='common'?years.find(y=>ids.length&&ids.every(iso=>accept(iso)(y))):null;
    return ids.map(iso=>{
      const gvaYear=(mode==='latest'?years.find(y=>accept(iso)(y)):mode==='common'?common:Number(mode))??null;
      const start=gvaYear==null?null:gvaYear-span+1;
      const rows=selectedGroups.map(g=>{
        const gva=gvaYear==null?null:(byKey.get(iso+'/'+gvaYear)||[]).find(r=>r.group_id===g.id);
        const obs=[];
        const find=y=>(byKey.get(iso+'/'+y)||[]).find(r=>r.group_id===g.id&&finite(r[bm.key]));
        if(gvaYear!=null)for(let y=start;y<=gvaYear;y++){const r=find(y);if(r)obs.push(r);}
        let fallback=false;
        if(gvaYear!=null&&!obs.length)for(let y=gvaYear+1;y<=gvaYear+ahead;y++){const r=find(y);if(r){obs.push(r);fallback=true;break;}}
        const base=gva||obs.at(-1);
        if(!base)return null;
        const row=Object.fromEntries(Object.keys(base).map(k=>[k,null]));
        for(const k of ['iso3','economy','group_id','research_group','sector'])row[k]=base[k];
        for(const [k,v]of Object.entries(gva||{}))if(k.startsWith('gva_'))row[k]=v;
        const avg=key=>{const v=obs.map(r=>r[key]).filter(finite);return v.length===obs.length&&v.length?v.reduce((a,b)=>a+b,0)/v.length:null;};
        const used=obs.map(r=>r.year);
        row.year=null;row.gva_year=gvaYear;row.employment_year=null;
        row.berd_year=fallback?`${used[0]} (nearest year; no R&D in ${start}–${gvaYear})`:used.length?`${start}–${gvaYear} average (${used.length} of ${span} years: ${used.join(', ')})`:`${start}–${gvaYear} average (no observations)`;
        row.berd_years_used=used.join(';');row.berd_years_count=fallback?0:used.length;row.berd_average_window=`${start}-${gvaYear}`;row.berd_nearest_year=fallback?used[0]:null;
        if(used.length){
          for(const k of ['berd_assigned_usd','berd_share_percent'])row[k]=avg(k);
          const currencies=[...new Set(obs.map(r=>r.berd_currency))];
          row.berd_currency=currencies.length===1?currencies[0]:null;row.berd_assigned_local=currencies.length===1?avg('berd_assigned_local'):null;
          row.berd_coverage=obs.every(r=>r.berd_coverage==='complete')?'complete':'partial';
          row.berd_source=[...new Set(obs.map(r=>r.berd_source).filter(Boolean))].join('; ');
          row.berd_scope=[...new Set(obs.map(r=>r.berd_scope).filter(Boolean))].join('; ');
          row.berd_flags=[...new Set(obs.map(r=>r.berd_flags).filter(Boolean))].join('; ')||null;
        }else row.berd_coverage='unavailable';
        const last=obs.at(-1)?.details?.BERD;
        row.details={GVA:gva?.details?.GVA||{expression:'{}',missing:'No usable source year',note:'No observation.'},
          BERD:used.length?{expression:`mean of ${used.length} annual values (${used.join(', ')}); latest: ${last?.expression||'{}'}`,missing:last?.missing||'',note:fallback?`No R&D observation in ${start}–${gvaYear}; the nearest later year (${used[0]}) is used instead.`:`Simple average of the years with an observation in ${start}–${gvaYear}. US$ values are averages of each year's current-US$ amounts, converted at that year's exchange rate.${obs.some(r=>r.berd_coverage!=='complete')?' At least one year has partial coverage.':''}`}
            :{expression:'{}',missing:'No usable source year',note:`No observation in ${start}–${gvaYear}.`}};
        for(const k of ['berd_percent_gva','berd_usd_per_worker','gva_usd_per_worker'])row[k]=null;
        row.join_rule=fallback?`GVA in ${gvaYear}; BERD from nearest later year ${used[0]}; ratios and cross-metric context withheld`:`GVA in ${gvaYear}; BERD averaged over ${start}-${gvaYear}; ratios and cross-metric context withheld`;
        return row;
      }).filter(Boolean);
      const counts=rows.map(r=>r.berd_years_count).filter(c=>c>0),nearest=[...new Set(rows.map(r=>r.berd_nearest_year).filter(finite))];
      return {iso,year:null,gvaYear,berdYear:null,nearest,berdWindow:gvaYear==null?null:[start,gvaYear],berdYearsMin:counts.length?Math.min(...counts):0,berdYearsMax:counts.length?Math.max(...counts):0,span,rows};
    });
  }
  function yearLabel(a){
    if(a.berdWindow!==undefined){
      if(!a.berdWindow)return 'GVA unavailable · R&D average unavailable';
      const n=a.berdYearsMin===a.berdYearsMax?a.berdYearsMax:`${a.berdYearsMin}–${a.berdYearsMax}`,near=a.nearest?.length?a.nearest.join(', '):null;
      if(!a.berdYearsMax&&near)return `GVA ${a.gvaYear} · R&D ${near} (nearest year; no R&D in ${a.berdWindow[0]}–${a.berdWindow[1]})`;
      return `GVA ${a.gvaYear} · R&D average ${a.berdWindow[0]}–${a.berdWindow[1]} (${n} of ${a.span} years)`+(near?` · R&D ${near} for groups with no data in the window`:'');
    }
    return a.gvaYear!==undefined?`GVA ${a.gvaYear??'unavailable'} · R&D ${a.berdYear??'unavailable'}`:String(a.year??'no usable year');}
  function rank(items,key){return [...items].sort((a,b)=>{
    const x=a.row?.[key],y=b.row?.[key];
    return finite(x)&&finite(y)?y-x:finite(x)?-1:finite(y)?1:0;
  });}
  function change(first,last,prefix,mode){
    const key=prefix+(mode==='share'?'_share_percent':'_assigned_usd'),a=first?.[key],b=last?.[key],unit=mode==='share'?'percentage points':'percent';
    let reason='';
    if(!finite(a)||!finite(b))reason='Missing endpoint';
    else if(first.iso3!==last.iso3||first.group_id!==last.group_id||first.year>=last.year)reason='Endpoints must match economy and group, in chronological order';
    else if(first[prefix+'_coverage']!=='complete'||last[prefix+'_coverage']!=='complete')reason='Incomplete endpoint coverage';
    else if(!first[prefix+'_source']||first[prefix+'_source']!==last[prefix+'_source']||(prefix==='berd'&&first.berd_scope!==last.berd_scope))reason='Source or scope differs between endpoints';
    else if(mode!=='share'&&a<=0)reason='Percentage change needs a positive starting value';
    return {value:reason?null:mode==='share'?b-a:(b-a)/a*100,unit,reason,start:a??null,end:b??null};
  }
  return {finite,pairedLayouts,groups,measures,usable,select,pairedSelect,averagedSelect,yearLabel,rank,change};
})();
if(typeof module!=='undefined')module.exports=ResearchGroups;
