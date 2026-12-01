const clip=(code,creator,video,preset,group,seconds,top=0,bottom=1)=>({
  code,preset,group,seconds,
  crop:{x:0,y:top,w:1,h:bottom-top},
  url:'https://www.tiktok.com/@'+creator+'/video/'+video,
});

export const REFERENCE_COLLECTION=[
  clip('ZSsmeewvx','midletipe','7707386043053428001','glass_delta','Стекло и давление',86.6333,0.222,0.798),
  clip('ZSsmeUChY','mindconnect21','7706542116616342816','stack_depth','Гонки и каскады',64.5333,0,1),
  clip('ZSsmehy1j','moussaboyy','7640257702798593312','aperture_wave','Дуги и ободья',60.0667,0.15,0.84),
  clip('ZSsme5Tjn','3.1415sim','7659509630950706454','bloom_split','Рост и след',73.7667,0.2,0.8),
  clip('ZSsmeNNRL','music.bouncing.ba','7601942561116130582','spike_molt','Дуги и ободья',48.1667,0.22,0.79),
  clip('ZSsmeD3Jb','iaa.chaos','7710909855594188054','radial_sweep','Дуги и ободья',20.7,0.2,0.8),
  clip('ZSsmerRGr','lalaloxik','7684748792989551880','chord_weave','Рост и след',39.7,0.2,0.8),
  clip('ZSsmeeoFV','kaiwhayy','7709169223217450261','vortex','Рост и след',12.6,0,1),
  clip('ZSsmefDfb','music.bouncing.ba','7633824307918982422','cascade','Гонки и каскады',29.0667,0.225,0.8),
  clip('ZSsme5dk7','simulatedbounce','7566036554364259597',null,null,0),
  clip('ZSsmJGTGG','simulatedbounce','7563805938184916237','gate_carousel','Дуги и ободья',60.4,0.25,0.82),
  clip('ZSsmJVHFf','square.world5','7583251100157873421','maze_sprint','Гонки и каскады',49.2167,0.035,0.965),
  clip('ZSsmedHxM','amixzenon','7712343144120978689','chronorings','Дуги и ободья',46.6667,0.125,0.89),
  clip('ZSsmJbHDU','m.a.r.v.e.l10','7711800286481812750','comet_gates','Дуги и ободья',30.0333,0.21,0.925),
  clip('ZSsmJvKwo','squareworld0','7667523009749585166','pressure_race','Гонки и каскады',71.2333,0.065,0.91),
  clip('ZSsmJqqDu','thehypnoball','7701290980867165472','claw_press','Стекло и давление',40.0333,0.17,0.83),
  clip('ZSsmJ7Dhq','bounce_dance_2025','7494212202484813073','layered_arcs','Дуги и ободья',32.0667,0.2,0.8),
  clip('ZSsmJXxH6','xbongobeatsx','7707435788845321503','cone_press','Стекло и давление',30.0333,0.25,0.752),
  clip('ZSsmJVPWU','nexusboxlab','7691430849685900558','petal_press','Стекло и давление',27.0,0.225,0.776),
  clip('ZSsmJsppf','nexusboxlab','7710753082379881741','gate_press','Стекло и давление',29.9667,0.19,0.82),
  clip('ZSsmJTaRP','nexusboxlab','7708668029529246989','jaw_press','Стекло и давление',31.0,0.245,0.757),
  clip('ZSsmJTSEw','lalaloxik','7684749026956233991','chord_growth','Рост и след',27.9333,0.2,0.8),
  clip('ZSsmJ7CS8','ballzs7','7411206051111947552','chromatic_echo','Рост и след',65.2333,0.215,0.785),
];

export const REFERENCES_BY_PRESET=Object.fromEntries(REFERENCE_COLLECTION.filter(item=>item.preset).map(item=>[item.preset,item]));
