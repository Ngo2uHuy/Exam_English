'use strict';
// Topic taxonomy is authored here and paired with the Vietnamese names in PLAN.md.
// No content is fabricated by this generator; learning links are reviewed separately.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const names=[
  ['family','Family and relationships','Family members;Friends;Childcare;Generations;Supporting relatives'],
  ['daily-life','Daily life','Daily routines;Household chores;Time management;Personal budgets;Work-life balance'],
  ['food','Food and nutrition','Grocery shopping;Cooking;Eating out;Diets and nutrition;Food safety'],
  ['housing','Housing and cities','Renting a home;Buying and moving home;Household utilities;Neighbourhoods;Green living spaces'],
  ['shopping','Shopping and services','Retail stores;Online shopping;Returns and warranties;Customer service;Payments and offers'],
  ['travel','Travel and culture','Planning an itinerary;Booking accommodation;Sightseeing;Travel safety;Responsible tourism'],
  ['transport','Transport and logistics','Daily commuting;Public transport;Road safety;Freight transport;Supply chains'],
  ['learning','Learning and study skills','Schools;Study habits;Libraries and resources;Exam preparation;Lifelong learning'],
  ['university','University and research','Admissions;Student life;Laboratories;Research methods;Academic integrity'],
  ['careers','Jobs and careers','Job hunting;CVs and applications;Interviews;Starting a new job;Career development'],
  ['workplace','Workplace and human resources','Business email;Meetings and schedules;Remote work;Teamwork;Management and feedback'],
  ['business','Business and entrepreneurship','Business models;Market research;Starting a business;Business partnerships;Growth strategies'],
  ['marketing','Marketing and sales','Brands;Advertising;Media campaigns;Sales advice;Business negotiation'],
  ['finance','Finance and banking','Bank accounts;Saving and interest;Loans and credit;Investment basics;Digital payments'],
  ['economics','Economics and international trade','Supply and demand;Inflation;Economic indicators;Imports and exports;Fair trade'],
  ['law','Law and public administration','Rights and responsibilities;Basic contracts;Consumer rights;Public services;Privacy'],
  ['health','Healthcare and health','The body and symptoms;Medical appointments;Health and wellbeing;Disease prevention;Healthcare systems'],
  ['wellbeing','Psychology and wellbeing','Emotions;Stress;Motivation;Mental wellbeing habits;Finding support'],
  ['sports','Sport and exercise','Sports;Exercise and training;Competitions;Exercise safety;Physical recovery'],
  ['technology','Technology and software','Digital devices;Software development;Data;AI in everyday life;Digital safety'],
  ['media','Journalism and digital media','News;Fact-checking;Social media;Content creation;Online etiquette'],
  ['science','Natural sciences','Everyday physics;Basic chemistry;Biology;Earth science;Scientific thinking'],
  ['environment','Environment and climate','Pollution;Biodiversity;Climate change;Resource management;Recycling'],
  ['energy','Energy and sustainability','Renewable energy;Electricity use;Energy efficiency;Green buildings;Circular economy'],
  ['agriculture','Agriculture and food production','Crop farming;Livestock;Aquaculture;Agricultural technology;Rural development'],
  ['engineering','Industry and engineering','Manufacturing;Automation;Equipment maintenance;Quality management;Workplace safety'],
  ['architecture','Architecture and construction','Building design;Construction materials;Project management;Repairs and renovation;Architectural conservation'],
  ['arts','Arts and entertainment','Music;Cinema;Visual arts;Performing arts;Games and digital entertainment'],
  ['heritage','History and heritage','Historical events;Museums;Archaeology;Local traditions;Heritage conservation'],
  ['community','Society and community','Population;Multicultural societies;Volunteering;Equal opportunities;Community development'],
  ['space','Space and the future','Astronomy;Space exploration;Satellites;Future technology;Ethics of innovation'],
  ['communication','Communication and international cooperation','Intercultural communication;Politeness;Presentations;Academic discussion;International cooperation'],
];
const rows=fs.readFileSync(path.join(root,'PLAN.md'),'utf8').split('\n').filter(line=>/^\| \d+ \|/.test(line));
if(rows.length!==names.length)throw Error('PLAN domain count does not match the authored taxonomy');
const slug=text=>text.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const domains=[],topics=[];
const authored=Object.assign({},require('./topic-authoring/batch1.cjs'),require('./topic-authoring/batch2.cjs'),require('./topic-authoring/batch3.cjs'));
for(let i=0;i<rows.length;i++){
  const [,number,vi,children]=rows[i].split('|').map(s=>s.trim());
  const [id,en,enChildren]=names[i],viNames=children.split(';').map(s=>s.trim()),enNames=enChildren.split(';');
  if(Number(number)!==i+1||viNames.length!==5||enNames.length!==5)throw Error('Invalid domain '+id);
  domains.push({id,name_vi:vi,name_en:en,order:i+1});
  for(let j=0;j<5;j++)topics.push({id:id+'.'+slug(enNames[j]),domain_id:id,title_vi:viNames[j],title_en:enNames[j],keywords:authored[id][j][0].split(';').flatMap(pair=>pair.split('=')),exam:'both',level_min:1,level_max:5,order:j+1});
}
const file=path.join(root,'content/topics/catalog.json'),data=JSON.stringify({topic_domains:domains,topics},null,2)+'\n';
if(process.argv.includes('--check')){if(fs.readFileSync(file,'utf8')!==data)throw Error('catalog.json is out of date');}
else{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);}
console.log(JSON.stringify({domains:domains.length,topics:topics.length,authored_learning_units_added:0}));
