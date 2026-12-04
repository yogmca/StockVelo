import React from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, FlatList } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';

const WatchlistScreen = () => {
  const navigation = useNavigation();
  const route = useRoute();

  // Sample watchlist data - in real app, this would come from API or AsyncStorage
  const watchlist = [
    { symbol: 'AAPL', name: 'Apple Inc.', price: 185.42, change: +3.25 },
    { symbol: 'TSLA', name: 'Tesla Inc.', price: 245.80, change: -4.50 },
    { symbol: 'GOOGL', name: 'Alphabet Inc.', price: 142.30, change: +1.15 },
    { symbol: 'MSFT', name: 'Microsoft Corp.', price: 415.60, change: +2.80 },
    { symbol: 'AMZN', name: 'Amazon.com Inc.', price: 185.42, change: +3.25 },
  ];

  const handleAddStock = () => {
    // Add stock to watchlist from input
    navigation.goBack();
  };

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <Text style={styles.headerText}>My Watchlist</Text>
        <TouchableOpacity style={styles.addBtn} onPress={() => navigation.goBack()}>
          <Text style={styles.addBtnText}>Done</Text>
        </TouchableOpacity>
      </View>

      {watchlist.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyText}>Your watchlist is empty</Text>
          <Text style={styles.emptySubText}>Add stocks to track their performance</Text>
        </View>
      ) : (
        <FlatList
          data={watchlist}
          keyExtractor={(item) => item.symbol}
          horizontal={false}
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.watchlistItem} onPress={() => navigation.navigate('Trade', { stock: item })}>
              <View style={styles.itemInfo}>
                <Text style={styles.itemSymbol}>{item.symbol}</Text>
                <Text style={styles.itemName}>{item.name}</Text>
              </View>
              <View style={styles.itemPrice}>
                <Text style={styles.itemPriceText}>{item.price}</Text>
                <Text style={styles.itemChange}>
                  {item.change > 0 ? '+' : ''}{item.change}
                </Text>
              </View>
            </TouchableOpacity>
          )}
        )
      )}

      <View style={styles.addContainer}>
        <TouchableOpacity style={styles.addBtn} onPress={() => navigation.goBack()}>
          <Text style={styles.addBtnText}>+ Add Stock</Text>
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
  addBtn: {
    backgroundColor: '#00d4aa',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
  },
  addBtnText: {
    color: '#1a1a2e',
    fontSize: 14,
    fontWeight: '600',
  },
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 40,
  },
  emptyText: {
    color: '#666',
    fontSize: 16,
    marginBottom: 8,
  },
  emptySubText: {
    color: '#999',
    fontSize: 14,
  },
  watchlistItem: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 15,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  itemInfo: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  itemSymbol: {
    color: '#1a1a2e',
    fontSize: 14,
    fontWeight: '600',
    marginRight: 10,
  },
  itemName: {
    color: '#666',
    fontSize: 14,
  },
  itemPrice: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f5f5f5',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginLeft: 10,
  },
  itemPriceText: {
    color: '#1a1a2e',
    fontSize: 14,
    fontWeight: 'bold',
  },
  itemChange: {
    color: '#666',
    fontSize: 12,
    marginLeft: 4,
  },
  addContainer: {
    marginTop: 30,
    paddingBottom: 50,
  },
});

export default WatchlistScreen;