const LINE = {
  moon: 'M20.500 5.500A11.500 11.500 0 1 0 27 20.500 10 10 0 0 1 20.500 5.500Z',
  parking: 'M16 3.500a12.500 12.500 0 1 0 0 25 12.500 12.500 0 0 0 0-25ZM13 23V9.500h4.500a4.250 4.250 0 0 1 0 8.500H13',
  people: 'M12 6a4.250 4.250 0 1 0 0 8.500A4.250 4.250 0 0 0 12 6ZM4 26.500v-1.750a8 8 0 0 1 16 0v1.750M21 8a3.500 3.500 0 1 1 0 7M23.500 18.500a6.500 6.500 0 0 1 4.500 6.250v1.750',
  money: 'M4 8h24v16H4ZM4 13h24M8 19.500h6',
  key: 'M10 10.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11ZM15.500 16H28.500v4.500M23.500 16v3.500',
  trash: 'M6 10h20M12.500 10V6.500h7V10M8.500 10l1.250 16.500h12.500L23.500 10M14 14.500v7.500M18 14.500v7.500',
  pool: 'M11.500 19V8a3 3 0 0 1 5.500-1.500M20.500 19V8A3 3 0 0 1 26 6.500M11.500 11.500h9M11.500 15.500h9M4 23q3-2.500 6 0t6 0 6 0 6 0M4 27.500q3-2.500 6 0t6 0 6 0 6 0',
  smoke: 'M4 20.500h17v4.500H4ZM24.500 20.500V25M28 20.500V25M24.500 17c0-3.500-4-2.500-4-6s3.500-2.500 3.500-5.500M28 17c0-4.500-3.500-4-3-8',
  paw: 'M16 16.500c4 0 7.500 4.500 7.500 7.500 0 2.500-2 3.500-4 3-2.250-.5-4.750-.5-7 0-2 .5-4-.5-4-3 0-3 3.500-7.500 7.500-7.500ZM7 12.500a2 2.750 0 1 0 0 5.500 2 2.750 0 0 0 0-5.500ZM12.250 6a2.250 3 0 1 0 0 6 2.250 3 0 0 0 0-6ZM19.750 6a2.250 3 0 1 0 0 6 2.250 3 0 0 0 0-6ZM25 12.500a2 2.750 0 1 0 0 5.500 2 2.750 0 0 0 0-5.500Z',
  wash: 'M6.500 4.500h19v23h-19ZM16 12a6.250 6.250 0 1 0 0 12.500A6.250 6.250 0 0 0 16 12ZM10 8.250h4M22 8.250h.5',
  gym: 'M4 13v6M8 9.500v13M24 9.500v13M28 13v6M8 16h16',
  bell: 'M6 22a10 10 0 0 1 20 0ZM3.500 25.500h25M16 12V8.500M13.500 8.500h5',
  house: 'M8.500 27.500V13.500a7.500 7.500 0 0 1 15 0v14M4.500 27.500h23M19.500 19v1.500'
}

const TOPICS = [
  [/noise|quiet/i, 'moon'], [/park|\bcars?\b|vehicle/i, 'parking'],
  [/smok|vap/i, 'smoke'], [/\bpets?\b|\bdogs?\b|animal/i, 'paw'],
  [/deposit|money|damage|fee|pay/i, 'money'], [/check|arriv|\bkeys?\b|depart/i, 'key'],
  [/trash|waste|recycl|garbage/i, 'trash'], [/pool|swim/i, 'pool'],
  [/laundry|wash/i, 'wash'], [/gym|amenit|wi-?fi|fitness/i, 'gym'],
  [/guest|visitor|stay|occupan/i, 'people'], [/emergenc|help|safety|fire/i, 'bell']
]

export function symbol(section) {
  const topic = TOPICS.find(([pattern]) => pattern.test(section))
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 32 32')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', LINE[topic ? topic[1] : 'house'])
  svg.append(path)
  return svg
}
