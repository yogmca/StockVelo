import React from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useNavigation } from '@react-navigation/native';

const HomeScreen = ({ navigation }) => {
  const navigate = useNavigation();

  const stocks = [
    { symbol: 'AAPL', name: 'Apple Inc.', price: 185.42, change: +3.25, changePercent: +1.78 },
    { symbol: 'TSLA', name: 'Tesla Inc.', price: 245.80, change: -4.50, changePercent: -1.80 },
    { symbol: 'GOOGL', name: 'Alphabet Inc.', price: 142.30, change: +1.15, changePercent: +0.81 },
    { symbol: 'MSFT', name: 'Microsoft Corp.', price: 415.60, change: +2.80, changePercent: +0.68 },
  ];

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <Text style={styles.headerText}>Algo Trading System</Text>
        <Text style={styles.subheader}>Market Dashboard</Text>
      </View>

      <View style={styles.welcome}>
        <Text style={styles.welcomeText}>Welcome back!</Text>
        <Text style={styles.subWelcome}>Here's your market overview</Text>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.stockGrid}
      >
        {stocks.map((stock) => (
          <TouchableOpacity
            key={stock.symbol}
            style={styles.stockCard}
            onPress={() => navigation.navigate('Trade', { stock })}>
            <View style={styles.stockInfo}>
              <Text style={styles.symbol}>{stock.symbol}</Text>
              <Text style={styles.stockName}>{stock.name}</Text>
            </View>
            <View style={styles.stockPrice}>
              <Text style={styles.price}>${stock.price.toFixed(2)}</Text>
              <Text style={styles.change}>
                {stock.change > 0 ? '+' : ''}{stock.change} ({stock.changePercent > 0 ? '+' : ''}{stock.changePercent}%)
              </Text>
            </View>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <View style={styles.actions}>
        <TouchableOpacity style={styles.btnWatchlist} onPress={() => navigation.navigate('Watchlist')}>
          <Text style={styles.btnText}>Watchlist</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.btnTrade} onPress={() => navigation.navigate('Trade')}>
          <Text style={styles.btnText}>New Trade</Text>
        </TouchableOpacity>
      </View>

      <ActivityIndicator size='small' color='#1a1a2e' />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fafafa',
    padding: 20,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 30,
  },
  headerText: {
    color: '#1a1a2e',
    fontSize: 28,
    fontWeight: 'bold',
  },
  subheader: {
    color: '#666',
    fontSize: 14,
  },
  welcome: {
    marginBottom: 20,
  },
  welcomeText: {
    color: '#1a1a2e',
    fontSize: 18,
    fontWeight: '600',
  },
  subWelcome: {
    color: '#666',
    fontSize: 14,
  },
  stockGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  stockCard: {
    width: '48%',
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 15,
    marginBottom: 15,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
    alignItems: 'center',
    transition: 'transform 0.2s',
  },
  stockInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  symbol: {
    color: '#1a1a2e',
    fontSize: 14,
    fontWeight: '600',
    marginRight: 6,
  },
  stockName: {
    color: '#666',
    fontSize: 12,
  },
  stockPrice: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  price: {
    color: '#1a1a2e',
    fontSize: 18,
    fontWeight: 'bold',
  },
  change: {
    fontSize: 12,
    color: '#666',
  },
  actions: {
    flexDirection: 'row',
    marginTop: 20,
    gap: 10,
  },
  btnWatchlist: {
    flex: 1,
    backgroundColor: '#1a1a2e',
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  btnTrade: {
    flex: 1,
    backgroundColor: '#00d4aa',
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  btnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
});

export default HomeScreen;